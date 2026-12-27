'use strict';

const crypto = require('crypto');
const path = require('path');
const JsonStore = require('../dao/JsonStore.cjs');
const { ConflictError, ValidationError } = require('../services/ValidationError.cjs');
const { PAYMENT_STATUSES } = require('../adapters/payment/PaymentAdapter.cjs');

const TERMINAL_OR_NON_DUPLICABLE_STATUSES = new Set([
  PAYMENT_STATUSES.APPROVED,
  PAYMENT_STATUSES.PENDING,
  PAYMENT_STATUSES.PENDING_3DS,
]);

class IdempotencyLockManager {
  constructor({ dataDir, orderDao, logger = null }) {
    if (!dataDir || !orderDao) {
      throw new ValidationError('IdempotencyLockManager requiere dataDir y orderDao.');
    }
    this.store = new JsonStore(path.join(dataDir, 'idempotency.json'), {});
    this.orderDao = orderDao;
    this.logger = logger;
    this.activeTaskLocks = new Set();
    this.activeKeyLocks = new Map();
  }

  buildKey({ taskId, profileId, productUrl, variantId = null, explicitKey = null }) {
    if (explicitKey && typeof explicitKey === 'string') {
      return explicitKey.trim();
    }
    if (!taskId || !profileId || !productUrl) {
      throw new ValidationError('buildKey requiere taskId, profileId y productUrl.');
    }

    const normalizedUrl = String(productUrl).trim().toLowerCase().replace(/\/+$/, '');
    const normalizedVariant = String(variantId || 'default').trim().toLowerCase();
    const digest = crypto
      .createHash('sha256')
      .update(`${taskId}|${profileId}|${normalizedUrl}|${normalizedVariant}`)
      .digest('hex')
      .slice(0, 24);

    return `idem_${digest}`;
  }

  async acquire({ taskId, idempotencyKey, profileId, productKey }) {
    if (!taskId || !idempotencyKey) {
      throw new ValidationError('acquire requiere taskId e idempotencyKey.');
    }

    if (this.activeTaskLocks.has(taskId) || this.activeKeyLocks.has(idempotencyKey)) {
      throw new ConflictError('La tarea o clave de idempotencia ya tiene un lock activo en ejecución.', {
        taskId,
        idempotencyKey,
      });
    }

    // Verifica primero órdenes persistidas para evitar cualquier duplicación tras reinicio
    const existingOrder = this.orderDao.findByIdempotencyKey(idempotencyKey);
    if (existingOrder && TERMINAL_OR_NON_DUPLICABLE_STATUSES.has(existingOrder.paymentStatus)) {
      this.logger?.warn('IdempotencyLockManager', 'duplicate_checkout_prevented_by_order', {
        taskId,
        idempotencyKey,
        orderId: existingOrder.orderId,
        paymentStatus: existingOrder.paymentStatus,
      });
      return {
        acquired: false,
        reason: 'already_processed',
        existingOrder,
      };
    }

    const ledger = this.store.readSync();
    const ledgerEntry = ledger[idempotencyKey];
    if (ledgerEntry && TERMINAL_OR_NON_DUPLICABLE_STATUSES.has(ledgerEntry.status)) {
      this.logger?.warn('IdempotencyLockManager', 'duplicate_checkout_prevented_by_ledger', {
        taskId,
        idempotencyKey,
        status: ledgerEntry.status,
      });
      return {
        acquired: false,
        reason: 'already_processed',
        existingRecord: ledgerEntry,
      };
    }

    // Lock sincrónico en memoria antes de persistir para evitar condiciones de carrera entre ticks
    this.activeTaskLocks.add(taskId);
    this.activeKeyLocks.set(idempotencyKey, {
      taskId,
      profileId,
      productKey,
      acquiredAt: new Date().toISOString(),
    });

    try {
      await this.store.enqueueMutation((state) => {
        state[idempotencyKey] = {
          taskId,
          profileId,
          productKey,
          status: 'in_progress',
          orderId: null,
          lockedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        return state;
      });
    } catch (err) {
      this.activeTaskLocks.delete(taskId);
      this.activeKeyLocks.delete(idempotencyKey);
      throw err;
    }

    return {
      acquired: true,
      idempotencyKey,
    };
  }

  async markOutcome(idempotencyKey, { status, orderId = null, reason = null }) {
    if (!idempotencyKey) return null;
    return this.store.enqueueMutation((state) => {
      const prev = state[idempotencyKey] || {};
      const next = {
        ...prev,
        status,
        orderId,
        reason,
        updatedAt: new Date().toISOString(),
      };
      state[idempotencyKey] = next;
      return { nextState: state, returnValue: next };
    });
  }

  release({ taskId, idempotencyKey }) {
    if (taskId) this.activeTaskLocks.delete(taskId);
    if (idempotencyKey) this.activeKeyLocks.delete(idempotencyKey);
  }

  getStatus() {
    return {
      activeTaskCount: this.activeTaskLocks.size,
      activeKeyCount: this.activeKeyLocks.size,
      activeTaskIds: Array.from(this.activeTaskLocks),
    };
  }
}

module.exports = IdempotencyLockManager;