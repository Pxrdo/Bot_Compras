'use strict';

const crypto = require('crypto');
const { BudgetExceededError, ValidationError } = require('../services/ValidationError.cjs');
const { PAYMENT_STATUSES } = require('../adapters/payment/PaymentAdapter.cjs');

const COUNTED_ORDER_STATUSES = new Set([
  PAYMENT_STATUSES.APPROVED,
  PAYMENT_STATUSES.PENDING,
  PAYMENT_STATUSES.PENDING_3DS,
]);

function normalizeProductKey(productUrl, variantId = null) {
  const cleanUrl = String(productUrl || '').trim().toLowerCase().replace(/\/+$/, '');
  const cleanVariant = String(variantId || 'default').trim().toLowerCase();
  return `${cleanUrl}#${cleanVariant}`;
}

class BudgetGuard {
  constructor({ orderDao, settingsDao, profileDao = null, logger = null }) {
    if (!orderDao || !settingsDao) {
      throw new ValidationError('BudgetGuard requiere orderDao y settingsDao.');
    }
    this.orderDao = orderDao;
    this.settingsDao = settingsDao;
    this.profileDao = profileDao;
    this.logger = logger;
    this.reservations = new Map();
  }

  _sumReservedGlobal() {
    let total = 0;
    for (const r of this.reservations.values()) {
      total += r.amountMxn;
    }
    return Number(total.toFixed(2));
  }

  _sumReservedForProfile(profileId) {
    let total = 0;
    for (const r of this.reservations.values()) {
      if (r.profileId === profileId) total += r.amountMxn;
    }
    return Number(total.toFixed(2));
  }

  _sumReservedUnits(profileId, productKey) {
    let units = 0;
    for (const r of this.reservations.values()) {
      if (r.profileId === profileId && r.productKey === productKey) {
        units += r.quantity;
      }
    }
    return units;
  }

  _sumPersistedUnits(profileId, productKey) {
    return this.orderDao
      .findAll((o) => {
        if (o.profileId !== profileId) return false;
        if (!COUNTED_ORDER_STATUSES.has(o.paymentStatus)) return false;
        return normalizeProductKey(o.productUrl, o.variantId) === productKey;
      })
      .reduce((acc, o) => acc + Number(o.quantity || 1), 0);
  }

  _sumPersistedSpent(profileId = null) {
    return this.orderDao
      .findAll((o) => {
        if (!COUNTED_ORDER_STATUSES.has(o.paymentStatus)) return false;
        if (profileId && o.profileId !== profileId) return false;
        return true;
      })
      .reduce((acc, o) => acc + Number(o.totalAmount || 0), 0);
  }

  reserve({ taskId, profileId, productUrl, variantId = null, amountMxn, quantity = 1 }) {
    const numericAmount = Number(amountMxn);
    const numericQty = Number(quantity);

    if (!profileId || !productUrl) {
      throw new ValidationError('BudgetGuard.reserve requiere profileId y productUrl.');
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new ValidationError('BudgetGuard.reserve requiere amountMxn positivo.');
    }
    if (!Number.isInteger(numericQty) || numericQty < 1) {
      throw new ValidationError('BudgetGuard.reserve requiere quantity entero >= 1.');
    }

    const settings = this.settingsDao.get();
    const profile = this.profileDao ? this.profileDao.findById(profileId) : null;
    const productKey = normalizeProductKey(productUrl, variantId);

    const maxUnitsPerProduct = Number(settings.maxUnitsPerProduct || 0);
    if (maxUnitsPerProduct > 0) {
      const currentUnits = this._sumPersistedUnits(profileId, productKey) + this._sumReservedUnits(profileId, productKey);
      if (currentUnits + numericQty > maxUnitsPerProduct) {
        throw new BudgetExceededError(
          `Límite de unidades por producto excedido para el perfil (${currentUnits + numericQty}/${maxUnitsPerProduct}).`,
          {
            scope: 'units_per_product',
            profileId,
            currentUnits,
            requestedUnits: numericQty,
            limit: maxUnitsPerProduct,
          }
        );
      }
    }

    const accountLimit = Number(
      profile?.budgetLimitMxn !== null && profile?.budgetLimitMxn !== undefined
        ? profile.budgetLimitMxn
        : settings.perAccountBudgetLimitMxn || 0
    );
    if (accountLimit > 0) {
      const accountUsed = this._sumPersistedSpent(profileId) + this._sumReservedForProfile(profileId);
      if (accountUsed + numericAmount > accountLimit) {
        throw new BudgetExceededError(
          `Presupuesto por cuenta excedido: $${(accountUsed + numericAmount).toFixed(2)} MXN supera el límite de $${accountLimit.toFixed(2)} MXN.`,
          {
            scope: 'per_account',
            profileId,
            usedMxn: accountUsed,
            requestedMxn: numericAmount,
            limitMxn: accountLimit,
          }
        );
      }
    }

    const globalLimit = Number(settings.globalBudgetLimitMxn || 0);
    if (globalLimit > 0) {
      const globalUsed = this._sumPersistedSpent(null) + this._sumReservedGlobal();
      if (globalUsed + numericAmount > globalLimit) {
        throw new BudgetExceededError(
          `Presupuesto global excedido: $${(globalUsed + numericAmount).toFixed(2)} MXN supera el límite de $${globalLimit.toFixed(2)} MXN.`,
          {
            scope: 'global',
            usedMxn: globalUsed,
            requestedMxn: numericAmount,
            limitMxn: globalLimit,
          }
        );
      }
    }

    const reservationId = `res_${crypto.randomUUID()}`;
    this.reservations.set(reservationId, {
      reservationId,
      taskId,
      profileId,
      productKey,
      amountMxn: numericAmount,
      quantity: numericQty,
      reservedAt: new Date().toISOString(),
    });

    this.logger?.debug('BudgetGuard', 'budget_reserved', {
      reservationId,
      taskId,
      profileId,
      amountMxn: numericAmount,
      quantity: numericQty,
    });

    return reservationId;
  }

  commit(reservationId) {
    if (!reservationId) return false;
    return this.reservations.delete(reservationId);
  }

  release(reservationId) {
    if (!reservationId) return false;
    const existed = this.reservations.delete(reservationId);
    if (existed) {
      this.logger?.debug('BudgetGuard', 'budget_released', { reservationId });
    }
    return existed;
  }

  getSnapshot() {
    const settings = this.settingsDao.get();
    const globalSpentMxn = Number(this._sumPersistedSpent(null).toFixed(2));
    const globalReservedMxn = this._sumReservedGlobal();
    const globalLimitMxn = Number(settings.globalBudgetLimitMxn || 0);
    const remainingGlobalMxn =
      globalLimitMxn > 0 ? Number(Math.max(0, globalLimitMxn - globalSpentMxn - globalReservedMxn).toFixed(2)) : null;

    return {
      globalSpentMxn,
      globalReservedMxn,
      globalLimitMxn,
      remainingGlobalMxn,
      perAccountBudgetLimitMxn: Number(settings.perAccountBudgetLimitMxn || 0),
      maxUnitsPerProduct: Number(settings.maxUnitsPerProduct || 0),
      activeReservations: this.reservations.size,
    };
  }
}

module.exports = {
  BudgetGuard,
  normalizeProductKey,
};