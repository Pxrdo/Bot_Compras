'use strict';

const crypto = require('crypto');
const { ValidationError, PaymentError } = require('../../services/ValidationError.cjs');
const { isValidLuhn, detectCardBrand } = require('../../services/CardVault.cjs');

const PAYMENT_STATUSES = Object.freeze({
  APPROVED: 'approved',
  DECLINED: 'declined',
  PENDING: 'pending',
  PENDING_3DS: 'pending_3ds',
});

const CVV_MODES = Object.freeze({
  FIXED: 'fixed',
  TOKENIZED: 'tokenized',
});

const TOKEN_MODES = Object.freeze({
  GATEWAY_TOKEN: 'gateway_token',
  NETWORK_TOKEN: 'network_token',
  VAULT_PAN: 'vault_pan',
});

function validateExpiry(expMonth, expYear) {
  const month = Number(expMonth);
  let year = Number(expYear);
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    return { valid: false, reason: 'Mes de expiración inválido (01-12).' };
  }
  if (!Number.isInteger(year)) {
    return { valid: false, reason: 'Año de expiración inválido.' };
  }
  if (year < 100) {
    year += 2000;
  }

  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  if (year < currentYear || (year === currentYear && month < currentMonth)) {
    return { valid: false, reason: 'La tarjeta se encuentra expirada.' };
  }

  return {
    valid: true,
    expMonth: String(month).padStart(2, '0'),
    expYear: String(year),
  };
}

class PaymentTokenizationContract {
  async tokenize(_params) {
    throw new PaymentError('La implementación de tokenización debe implementar tokenize().', {
      code: 'TOKENIZER_NOT_IMPLEMENTED',
      retryable: false,
      paymentStatus: PAYMENT_STATUSES.DECLINED,
    });
  }

  validateToken(_tokenRecord) {
    throw new PaymentError('La implementación de tokenización debe implementar validateToken().', {
      code: 'TOKENIZER_NOT_IMPLEMENTED',
      retryable: false,
      paymentStatus: PAYMENT_STATUSES.DECLINED,
    });
  }
}

class LocalGatewayTokenizer extends PaymentTokenizationContract {
  constructor({ ttlSeconds = 300 } = {}) {
    super();
    this.ttlSeconds = ttlSeconds;
  }

  async tokenize({ cardMeta, decryptedSecret, idempotencyKey }) {
    if (!cardMeta || !decryptedSecret) {
      throw new ValidationError('Se requieren metadatos de tarjeta y secreto descifrado para tokenizar.');
    }

    const nowMs = Date.now();
    const expiresAt = new Date(nowMs + this.ttlSeconds * 1000).toISOString();
    const providerToken = String(decryptedSecret.gatewayToken || '').trim();

    if (providerToken) {
      return {
        tokenId: `tok_ext_${crypto.createHash('sha256').update(providerToken).digest('hex').slice(0, 16)}`,
        tokenValue: providerToken,
        tokenMode: cardMeta.tokenMode || TOKEN_MODES.GATEWAY_TOKEN,
        bankCode: cardMeta.bankCode,
        brand: cardMeta.brand,
        last4: cardMeta.last4,
        expiresAt,
        idempotencyKey,
      };
    }

    const panDigits = String(decryptedSecret.pan || '').replace(/\D/g, '');
    if (!isValidLuhn(panDigits)) {
      throw new ValidationError('Número de tarjeta inválido al generar token de pasarela.');
    }

    const opaquePayload = crypto
      .createHash('sha256')
      .update(`${cardMeta.id}:${cardMeta.bankCode}:${idempotencyKey}:${nowMs}:${crypto.randomBytes(12).toString('hex')}`)
      .digest('hex');

    return {
      tokenId: `tok_loc_${opaquePayload.slice(0, 16)}`,
      tokenValue: `tok_${cardMeta.bankCode.toLowerCase()}_${opaquePayload.slice(0, 32)}`,
      tokenMode: TOKEN_MODES.GATEWAY_TOKEN,
      bankCode: cardMeta.bankCode,
      brand: detectCardBrand(panDigits),
      last4: panDigits.slice(-4),
      expiresAt,
      idempotencyKey,
    };
  }

  validateToken(tokenRecord) {
    if (!tokenRecord || !tokenRecord.tokenId || !tokenRecord.tokenValue || !tokenRecord.expiresAt) {
      return { valid: false, reason: 'Registro de token incompleto.' };
    }
    if (Date.parse(tokenRecord.expiresAt) <= Date.now()) {
      return { valid: false, reason: 'Token de pago expirado.' };
    }
    return { valid: true, reason: null };
  }
}

class PaymentAdapter {
  constructor({ bankCode, supportedCvvModes = [CVV_MODES.FIXED, CVV_MODES.TOKENIZED], tokenizer = null, logger = null }) {
    if (!bankCode) {
      throw new ValidationError('PaymentAdapter requiere bankCode.');
    }
    this.bankCode = String(bankCode).toUpperCase();
    this.supportedCvvModes = supportedCvvModes;
    this.tokenizer = tokenizer || new LocalGatewayTokenizer();
    this.logger = logger;
  }

  validateCardConfiguration(cardMeta, decryptedSecret) {
    if (!cardMeta) {
      throw new ValidationError('Metadatos de tarjeta requeridos.');
    }

    const cvvMode = cardMeta.cvvMode || CVV_MODES.FIXED;
    if (!this.supportedCvvModes.includes(cvvMode)) {
      throw new ValidationError(`El banco ${this.bankCode} no soporta el modo CVV "${cvvMode}".`);
    }

    const expiryCheck = validateExpiry(cardMeta.expMonth, cardMeta.expYear);
    if (!expiryCheck.valid) {
      throw new ValidationError(expiryCheck.reason, { field: 'expiry' });
    }

    if (!decryptedSecret || typeof decryptedSecret !== 'object') {
      throw new ValidationError('Secreto de tarjeta no disponible.');
    }

    const hasGatewayToken = Boolean(String(decryptedSecret.gatewayToken || '').trim());
    const panDigits = String(decryptedSecret.pan || '').replace(/\D/g, '');
    if (!hasGatewayToken && !isValidLuhn(panDigits)) {
      throw new ValidationError('La tarjeta requiere un PAN válido (Luhn) o un token de pasarela.');
    }

    const cvvDigits = String(decryptedSecret.cvv || '').replace(/\D/g, '');
    if (cvvMode === CVV_MODES.FIXED && (cvvDigits.length < 3 || cvvDigits.length > 4)) {
      throw new ValidationError('El modo CVV fijo requiere un código de seguridad de 3 o 4 dígitos.');
    }

    if (cvvMode === CVV_MODES.TOKENIZED && !hasGatewayToken && (cvvDigits.length < 3 || cvvDigits.length > 4)) {
      throw new ValidationError('El modo tokenizado requiere un gatewayToken o un CVV de emisión de token.');
    }

    return {
      cvvMode,
      expMonth: expiryCheck.expMonth,
      expYear: expiryCheck.expYear,
      hasGatewayToken,
      last4: cardMeta.last4 || panDigits.slice(-4),
      brand: cardMeta.brand || (panDigits ? detectCardBrand(panDigits) : 'Other'),
    };
  }

  async prepareInstruction({ cardMeta, decryptedSecret, amountMxn, currency = 'MXN', idempotencyKey, orderRef = null }) {
    const validated = this.validateCardConfiguration(cardMeta, decryptedSecret);
    const numericAmount = Number(amountMxn);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new ValidationError('El monto de pago debe ser un número positivo.');
    }
    if (!idempotencyKey) {
      throw new ValidationError('idempotencyKey es obligatorio para preparar una instrucción de pago.');
    }

    let tokenRecord = null;
    if (validated.cvvMode === CVV_MODES.TOKENIZED || validated.hasGatewayToken) {
      tokenRecord = await this.tokenizer.tokenize({
        cardMeta,
        decryptedSecret,
        idempotencyKey,
      });
      const tokenCheck = this.tokenizer.validateToken(tokenRecord);
      if (!tokenCheck.valid) {
        throw new PaymentError(tokenCheck.reason, {
          code: 'INVALID_PAYMENT_TOKEN',
          retryable: false,
          paymentStatus: PAYMENT_STATUSES.DECLINED,
        });
      }
    }

    const instruction = {
      bankCode: this.bankCode,
      cardId: cardMeta.id,
      cardAlias: cardMeta.alias || `${this.bankCode}-${validated.last4}`,
      brand: validated.brand,
      last4: validated.last4,
      holderName: cardMeta.holderName,
      expMonth: validated.expMonth,
      expYear: validated.expYear,
      cvvMode: validated.cvvMode,
      tokenMode: tokenRecord ? tokenRecord.tokenMode : TOKEN_MODES.VAULT_PAN,
      tokenId: tokenRecord ? tokenRecord.tokenId : null,
      amountMxn: numericAmount,
      currency,
      idempotencyKey,
      orderRef,
      checkoutCredentials: {
        pan: decryptedSecret.pan || null,
        cvv: decryptedSecret.cvv || null,
        gatewayToken: tokenRecord ? tokenRecord.tokenValue : null,
      },
    };

    this.logger?.info('PaymentAdapter', 'payment_instruction_prepared', {
      bankCode: this.bankCode,
      cardId: cardMeta.id,
      last4: validated.last4,
      brand: validated.brand,
      cvvMode: validated.cvvMode,
      tokenMode: instruction.tokenMode,
      tokenId: instruction.tokenId,
      amountMxn: numericAmount,
      currency,
      idempotencyKey,
    });

    return instruction;
  }

  classifyGatewayResponse(rawResponse = {}) {
    const normalizedStatus = String(rawResponse.status || rawResponse.paymentStatus || '').trim().toLowerCase();
    const rawCode = String(rawResponse.code || rawResponse.declineCode || '').trim().toLowerCase();
    const message = String(rawResponse.message || rawResponse.reason || '').trim();

    if (
      normalizedStatus === PAYMENT_STATUSES.APPROVED ||
      normalizedStatus === 'succeeded' ||
      normalizedStatus === 'authorized' ||
      normalizedStatus === 'captured'
    ) {
      return {
        paymentStatus: PAYMENT_STATUSES.APPROVED,
        retryable: false,
        allowFallback: false,
        requiresAction: false,
        reason: message || 'Pago aprobado por emisor.',
      };
    }

    if (
      normalizedStatus === PAYMENT_STATUSES.PENDING_3DS ||
      normalizedStatus === 'requires_action' ||
      rawCode.includes('3ds') ||
      rawCode.includes('challenge')
    ) {
      return {
        paymentStatus: PAYMENT_STATUSES.PENDING_3DS,
        retryable: false,
        allowFallback: false,
        requiresAction: true,
        reason: message || 'El banco requiere verificación 3D Secure (3DS).',
      };
    }

    if (
      normalizedStatus === PAYMENT_STATUSES.PENDING ||
      normalizedStatus === 'processing' ||
      normalizedStatus === 'queued'
    ) {
      return {
        paymentStatus: PAYMENT_STATUSES.PENDING,
        retryable: false,
        allowFallback: false,
        requiresAction: false,
        reason: message || 'Pago en proceso de confirmación bancaria.',
      };
    }

    const softDecline =
      rawCode.includes('timeout') ||
      rawCode.includes('network') ||
      rawCode.includes('issuer_unavailable');

    return {
      paymentStatus: PAYMENT_STATUSES.DECLINED,
      retryable: softDecline,
      allowFallback: true,
      requiresAction: false,
      reason: message || 'Transacción rechazada por el emisor bancario.',
    };
  }

  async authorizeSimulated({ instruction, simulationOutcome = null }) {
    const outcome = simulationOutcome || { status: PAYMENT_STATUSES.APPROVED };
    const classified = this.classifyGatewayResponse(outcome);
    const txSeed = crypto
      .createHash('sha256')
      .update(`${this.bankCode}:${instruction.idempotencyKey}:${instruction.last4}`)
      .digest('hex');

    const result = {
      status: classified.paymentStatus,
      paymentStatus: classified.paymentStatus,
      code: outcome.code || outcome.declineCode || null,
      transactionId: outcome.transactionId || `tx_${this.bankCode.toLowerCase()}_${txSeed.slice(0, 12)}`,
      authCode: classified.paymentStatus === PAYMENT_STATUSES.APPROVED ? txSeed.slice(12, 18).toUpperCase() : null,
      bankCode: this.bankCode,
      cardId: instruction.cardId,
      cardLast4: instruction.last4,
      tokenId: instruction.tokenId,
      cvvMode: instruction.cvvMode,
      allowFallback: classified.allowFallback,
      retryable: classified.retryable,
      requiresAction: classified.requiresAction,
      actionUrl: classified.requiresAction
        ? outcome.actionUrl || `https://3ds.example.invalid/challenge/${txSeed.slice(0, 10)}`
        : null,
      reason: classified.reason,
      timestamp: new Date().toISOString(),
    };

    this.logger?.info('PaymentAdapter', 'payment_authorization_evaluated', {
      bankCode: result.bankCode,
      cardId: result.cardId,
      last4: result.cardLast4,
      paymentStatus: result.paymentStatus,
      transactionId: result.transactionId,
      requiresAction: result.requiresAction,
      idempotencyKey: instruction.idempotencyKey,
    });

    return result;
  }
}

module.exports = {
  PAYMENT_STATUSES,
  CVV_MODES,
  TOKEN_MODES,
  PaymentTokenizationContract,
  LocalGatewayTokenizer,
  PaymentAdapter,
  validateExpiry,
};