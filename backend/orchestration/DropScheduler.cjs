'use strict';

const EventEmitter = require('events');
const { ValidationError } = require('../services/ValidationError.cjs');

const MAX_TIMEOUT_MS = 2147483647;
const PRECISION_WINDOW_MS = 2000;

class DropScheduler extends EventEmitter {
  constructor({ logger = null, nowProvider = () => Date.now() } = {}) {
    super();
    this.logger = logger;
    this.nowProvider = nowProvider;
    this.entries = new Map();
  }

  _scheduleDriftSafe(entry, targetMs, timerField, callback) {
    const tick = () => {
      if (entry.cancelled) return;
      const remaining = targetMs - this.nowProvider();
      if (remaining <= 0) {
        entry[timerField] = null;
        callback();
        return;
      }

      // Reduce deriva del reloj de Node para esperas largas dividiendo en segmentos
      let delay;
      if (remaining > MAX_TIMEOUT_MS) {
        delay = MAX_TIMEOUT_MS;
      } else if (remaining > PRECISION_WINDOW_MS) {
        delay = Math.max(250, Math.floor(remaining / 2));
      } else {
        delay = remaining;
      }

      entry[timerField] = setTimeout(tick, delay);
      entry[timerField].unref?.();
    };

    tick();
  }

  schedule({ taskId, runAt, warmupLeadSeconds = 0, onWarmup = null, onTrigger }) {
    if (!taskId || typeof onTrigger !== 'function') {
      throw new ValidationError('DropScheduler.schedule requiere taskId y callback onTrigger.');
    }

    const runAtMs = typeof runAt === 'number' ? runAt : Date.parse(runAt);
    if (!Number.isFinite(runAtMs)) {
      throw new ValidationError('Fecha/hora programada inválida para el scheduler.');
    }

    this.cancel(taskId);

    const leadMs = Math.max(0, Number(warmupLeadSeconds || 0) * 1000);
    const warmupAtMs = leadMs > 0 ? runAtMs - leadMs : null;

    const entry = {
      taskId,
      runAtMs,
      runAtIso: new Date(runAtMs).toISOString(),
      warmupAtMs,
      warmupAtIso: warmupAtMs ? new Date(warmupAtMs).toISOString() : null,
      status: 'scheduled',
      cancelled: false,
      warmupTimer: null,
      triggerTimer: null,
    };

    this.entries.set(taskId, entry);

    if (warmupAtMs && typeof onWarmup === 'function' && warmupAtMs > this.nowProvider()) {
      this._scheduleDriftSafe(entry, warmupAtMs, 'warmupTimer', async () => {
        if (entry.cancelled) return;
        entry.status = 'warming';
        this.emit('warmup', { taskId, runAt: entry.runAtIso });
        try {
          await onWarmup(taskId);
        } catch (err) {
          this.logger?.warn('DropScheduler', 'scheduled_warmup_failed', { taskId, error: err.message });
        }
      });
    }

    this._scheduleDriftSafe(entry, runAtMs, 'triggerTimer', async () => {
      if (entry.cancelled) return;
      entry.status = 'triggered';
      this.entries.delete(taskId);
      this.emit('trigger', { taskId, runAt: entry.runAtIso });
      try {
        await onTrigger(taskId);
      } catch (err) {
        this.logger?.error('DropScheduler', 'scheduled_trigger_failed', { taskId, error: err.message });
      }
    });

    this.logger?.info('DropScheduler', 'task_scheduled', {
      taskId,
      runAt: entry.runAtIso,
      warmupAt: entry.warmupAtIso,
    });

    return {
      taskId: entry.taskId,
      runAt: entry.runAtIso,
      warmupAt: entry.warmupAtIso,
      status: entry.status,
    };
  }

  cancel(taskId) {
    const entry = this.entries.get(taskId);
    if (!entry) return false;
    entry.cancelled = true;
    if (entry.warmupTimer) clearTimeout(entry.warmupTimer);
    if (entry.triggerTimer) clearTimeout(entry.triggerTimer);
    this.entries.delete(taskId);
    this.emit('cancelled', { taskId });
    return true;
  }

  cancelAll() {
    for (const taskId of Array.from(this.entries.keys())) {
      this.cancel(taskId);
    }
  }

  getScheduled() {
    return Array.from(this.entries.values()).map((entry) => ({
      taskId: entry.taskId,
      runAt: entry.runAtIso,
      warmupAt: entry.warmupAtIso,
      status: entry.status,
      remainingMs: Math.max(0, entry.runAtMs - this.nowProvider()),
    }));
  }
}

module.exports = DropScheduler;