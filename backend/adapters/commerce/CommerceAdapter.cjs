'use strict';

const { ValidationError, CommerceError } = require('../../services/ValidationError.cjs');
const { PAYMENT_STATUSES } = require('../payment/PaymentAdapter.cjs');

const COMMERCE_STAGES = Object.freeze({
  SESSION: 'session',
  WARMUP: 'warmup',
  AVAILABILITY: 'availability',
  CART: 'cart',
  SHIPPING: 'shipping',
  BILLING_RFC: 'billing_rfc',
  PAYMENT: 'payment',
  CONFIRMATION: 'confirmation',
});

const MEXICAN_RFC_REGEX = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

function validateMexicanRfc(rfc) {
  const normalized = String(rfc || '').trim().toUpperCase();
  if (!MEXICAN_RFC_REGEX.test(normalized)) {
    return { valid: false, normalized, reason: 'Formato de RFC mexicano inválido (12 o 13 caracteres).' };
  }

  const dateOffset = normalized.length === 13 ? 4 : 3;
  const month = Number(normalized.slice(dateOffset + 2, dateOffset + 4));
  const day = Number(normalized.slice(dateOffset + 4, dateOffset + 6));
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return { valid: false, normalized, reason: 'Fecha contenida en el RFC fuera de rango válido.' };
  }

  return { valid: true, normalized, reason: null };
}

class CommerceAdapter {
  constructor({ logger = null } = {}) {
    this.logger = logger;
  }

  get mode() {
    throw new CommerceError('La subclase debe definir el getter mode.', {
      code: 'ADAPTER_NOT_IMPLEMENTED',
      retryable: false,
      stage: COMMERCE_STAGES.SESSION,
    });
  }

  async createSession(_params) {
    throw new CommerceError('La subclase debe implementar createSession().', {
      code: 'ADAPTER_NOT_IMPLEMENTED',
      retryable: false,
      stage: COMMERCE_STAGES.SESSION,
    });
  }

  async warmupSession(_session, _params) {
    throw new CommerceError('La subclase debe implementar warmupSession().', {
      code: 'ADAPTER_NOT_IMPLEMENTED',
      retryable: false,
      stage: COMMERCE_STAGES.WARMUP,
    });
  }

  async checkAvailability(_session, _params) {
    throw new CommerceError('La subclase debe implementar checkAvailability().', {
      code: 'ADAPTER_NOT_IMPLEMENTED',
      retryable: false,
      stage: COMMERCE_STAGES.AVAILABILITY,
    });
  }

  async executeCheckout(_session, _params) {
    throw new CommerceError('La subclase debe implementar executeCheckout().', {
      code: 'ADAPTER_NOT_IMPLEMENTED',
      retryable: false,
      stage: COMMERCE_STAGES.PAYMENT,
    });
  }

  async closeSession(_session) {
    throw new CommerceError('La subclase debe implementar closeSession().', {
      code: 'ADAPTER_NOT_IMPLEMENTED',
      retryable: false,
      stage: COMMERCE_STAGES.SESSION,
    });
  }

  async closeAll() {
    throw new CommerceError('La subclase debe implementar closeAll().', {
      code: 'ADAPTER_NOT_IMPLEMENTED',
      retryable: false,
      stage: COMMERCE_STAGES.SESSION,
    });
  }

  validateCheckoutInput({ task, profile, paymentContext, idempotencyKey }) {
    if (!task || !task.productUrl) {
      throw new ValidationError('La tarea requiere productUrl para ejecutar el checkout.');
    }

    const quantity = Number(task.quantity || 1);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new ValidationError('La cantidad solicitada debe ser un entero mayor o igual a 1.');
    }

    if (!profile || !profile.email) {
      throw new ValidationError('El perfil debe incluir un correo electrónico válido.');
    }

    const shipping = profile.shippingAddress || {};
    const requiredShipping = ['firstName', 'lastName', 'address1', 'city', 'state', 'postalCode', 'phone'];
    const missingShipping = requiredShipping.filter((field) => !String(shipping[field] || '').trim());
    if (missingShipping.length > 0) {
      throw new ValidationError(`Faltan campos de envío obligatorios: ${missingShipping.join(', ')}.`, {
        missingFields: missingShipping,
      });
    }

    const rfcCheck = validateMexicanRfc(profile.rfc);
    if (!rfcCheck.valid) {
      throw new ValidationError(rfcCheck.reason, { field: 'rfc' });
    }

    if (!paymentContext || typeof paymentContext.resolveCheckoutPayment !== 'function') {
      throw new ValidationError('paymentContext inválido: se requiere resolveCheckoutPayment().');
    }

    if (!idempotencyKey || typeof idempotencyKey !== 'string') {
      throw new ValidationError('Se requiere una clave de idempotencia válida para el checkout.');
    }

    return {
      quantity,
      normalizedRfc: rfcCheck.normalized,
    };
  }

  normalizeOrderResult(raw) {
    const validStatuses = new Set(Object.values(PAYMENT_STATUSES));
    const paymentStatus = validStatuses.has(raw.paymentStatus)
      ? raw.paymentStatus
      : PAYMENT_STATUSES.DECLINED;

    return {
      mode: this.mode,
      orderId: raw.orderId || null,
      confirmationCode: raw.confirmationCode || null,
      paymentStatus,
      totalAmount: Number(raw.totalAmount || 0),
      currency: raw.currency || 'MXN',
      shippingMethod: raw.shippingMethod || 'standard',
      cardUsedId: raw.cardUsedId || null,
      cardLast4: raw.cardLast4 || null,
      bankCode: raw.bankCode || null,
      fallbackUsed: Boolean(raw.fallbackUsed),
      transactionId: raw.transactionId || null,
      authCode: raw.authCode || null,
      requiresAction: paymentStatus === PAYMENT_STATUSES.PENDING_3DS,
      actionUrl: raw.actionUrl || null,
      receiptUrl: raw.receiptUrl || null,
      reason: raw.reason || null,
      attempts: Array.isArray(raw.attempts) ? raw.attempts : [],
      timestamp: raw.timestamp || new Date().toISOString(),
    };
  }
}

module.exports = {
  CommerceAdapter,
  COMMERCE_STAGES,
  validateMexicanRfc,
};