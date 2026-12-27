'use strict';

const { CommerceError, ValidationError } = require('../services/ValidationError.cjs');
const { COMMERCE_STAGES } = require('../adapters/commerce/CommerceAdapter.cjs');

class SessionWarmupManager {
  constructor({ settingsDao, logger = null, memoryReader = null }) {
    if (!settingsDao) {
      throw new ValidationError('SessionWarmupManager requiere settingsDao.');
    }
    this.settingsDao = settingsDao;
    this.logger = logger;
    this.memoryReader = memoryReader || (() => Math.round(process.memoryUsage().rss / (1024 * 1024)));
    this.entries = new Map();
  }

  _buildSessionKey(mode, profileId) {
    return `${mode}:${profileId}`;
  }

  getMemoryStats() {
    const settings = this.settingsDao.get();
    const maxMemoryMb = Number(settings.maxMemoryMb || 2048);
    const rssMb = Number(this.memoryReader());
    const utilizationPct = maxMemoryMb > 0 ? Math.min(100, Math.round((rssMb / maxMemoryMb) * 100)) : 0;

    let inUseCount = 0;
    for (const entry of this.entries.values()) {
      if (entry.inUse) inUseCount += 1;
    }

    return {
      rssMb,
      maxMemoryMb,
      utilizationPct,
      activeSessions: this.entries.size,
      inUseSessions: inUseCount,
      idleSessions: this.entries.size - inUseCount,
    };
  }

  async _evictIdleSessions(targetCount = 1) {
    const idle = Array.from(this.entries.values())
      .filter((e) => !e.inUse)
      .sort((a, b) => a.lastUsedAtMs - b.lastUsedAtMs);

    let evicted = 0;
    for (const entry of idle) {
      if (evicted >= targetCount) break;
      await this.closeSessionByKey(entry.sessionKey);
      evicted += 1;
    }
    return evicted;
  }

  async ensureMemoryHeadroom(maxMemoryMb) {
    const limit = Number(maxMemoryMb || this.settingsDao.get().maxMemoryMb || 2048);
    if (this.memoryReader() < limit) return;

    await this._evictIdleSessions(Math.max(2, Math.ceil(this.entries.size / 2)));

    const postEvictionMb = this.memoryReader();
    if (postEvictionMb >= limit) {
      throw new CommerceError(
        `Uso de memoria (${postEvictionMb} MB) alcanzó el umbral configurado (${limit} MB).`,
        {
          code: 'MEMORY_LIMIT_REACHED',
          retryable: true,
          stage: COMMERCE_STAGES.SESSION,
          details: { rssMb: postEvictionMb, maxMemoryMb: limit },
        }
      );
    }
  }

  async acquireSession({ adapter, profile, proxy = null, settings = null, warmupUrl = null }) {
    if (!adapter || !profile?.id) {
      throw new ValidationError('acquireSession requiere adapter y profile.id.');
    }

    const effectiveSettings = settings || this.settingsDao.get();
    const sessionKey = this._buildSessionKey(adapter.mode, profile.id);
    const existing = this.entries.get(sessionKey);

    if (existing) {
      existing.inUse = true;
      existing.lastUsedAtMs = Date.now();
      if (warmupUrl && !existing.session.warmedAt) {
        await adapter.warmupSession(existing.session, { targetUrl: warmupUrl, profile });
      }
      return existing.session;
    }

    await this.ensureMemoryHeadroom(effectiveSettings.maxMemoryMb);

    const session = await adapter.createSession({
      sessionKey,
      profile,
      proxy,
      settings: effectiveSettings,
    });

    if (warmupUrl) {
      await adapter.warmupSession(session, { targetUrl: warmupUrl, profile });
    }

    this.entries.set(sessionKey, {
      sessionKey,
      adapter,
      session,
      profileId: profile.id,
      inUse: true,
      lastUsedAtMs: Date.now(),
    });

    return session;
  }

  async releaseSession(sessionKey, { close = false } = {}) {
    const entry = this.entries.get(sessionKey);
    if (!entry) return;

    entry.inUse = false;
    entry.lastUsedAtMs = Date.now();

    if (close) {
      await this.closeSessionByKey(sessionKey);
    }
  }

  async closeSessionByKey(sessionKey) {
    const entry = this.entries.get(sessionKey);
    if (!entry) return;
    this.entries.delete(sessionKey);
    try {
      await entry.adapter.closeSession(entry.session);
    } catch (err) {
      this.logger?.warn('SessionWarmupManager', 'session_close_error', {
        sessionKey,
        error: err.message,
      });
    }
  }

  async warmupBatch({ adapter, items = [], settings = null, concurrency = 5 }) {
    const effectiveSettings = settings || this.settingsDao.get();
    const queue = items.slice();
    const warmed = [];
    const failed = [];
    const workerCount = Math.max(1, Math.min(Number(concurrency || 5), queue.length));

    const workers = Array.from({ length: workerCount }, async () => {
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item) break;
        const sessionKey = this._buildSessionKey(adapter.mode, item.profile.id);
        try {
          const session = await this.acquireSession({
            adapter,
            profile: item.profile,
            proxy: item.proxy || null,
            settings: effectiveSettings,
            warmupUrl: item.targetUrl,
          });
          await this.releaseSession(sessionKey, { close: false });
          warmed.push({
            profileId: item.profile.id,
            sessionKey,
            warmedAt: session.warmedAt,
            authenticated: Boolean(session.authenticated),
          });
        } catch (err) {
          failed.push({
            profileId: item.profile?.id || null,
            error: err.message,
          });
        }
      }
    });

    await Promise.all(workers);
    return {
      warmed,
      failed,
      memory: this.getMemoryStats(),
    };
  }

  async closeAll() {
    const keys = Array.from(this.entries.keys());
    await Promise.allSettled(keys.map((key) => this.closeSessionByKey(key)));
    this.entries.clear();
  }
}

module.exports = SessionWarmupManager;