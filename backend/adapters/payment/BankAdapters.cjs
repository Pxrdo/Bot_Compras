'use strict';

const { ValidationError, NotFoundError } = require('../../services/ValidationError.cjs');
const {
  PaymentAdapter,
  PAYMENT_STATUSES,
  CVV_MODES,
  LocalGatewayTokenizer,
} = require('./PaymentAdapter.cjs');

class BbvaPaymentAdapter extends PaymentAdapter {
  constructor({ tokenizer = null, logger = null } = {}) {
    super({
      bankCode: 'BBVA',
      supportedCvvModes: [CVV_MODES.TOKENIZED, CVV_MODES.FIXED],
      tokenizer,
      logger,
    });
    this.requires3dsThresholdMxn = 4000;
  }

  validateCardConfiguration(cardMeta, decryptedSecret) {
    const validated = super.validateCardConfiguration(cardMeta, decryptedSecret);
    return {
      ...validated,
      issuerProfile: {
        bank: 'BBVA México',
        prefersTokenizedDigitalCard: true,
        supports3ds2: true,
        recommendedCvvMode: CVV_MODES.TOKENIZED,
      },
    };
  }

  classifyGatewayResponse(rawResponse = {}) {
    const base = super.classifyGatewayResponse(rawResponse);
    const code = String(rawResponse.code || '').toLowerCase();
    if (code === 'bbva_dynamic_cvv_expired') {
      return {
        paymentStatus: PAYMENT_STATUSES.DECLINED,
        retryable: false,
        allowFallback: true,
        requiresAction: false,
        reason: 'CVV digital BBVA expirado; se habilita tarjeta de respaldo si está configurada.',
      };
    }
    return base;
  }
}

class SantanderPaymentAdapter extends PaymentAdapter {
  constructor({ tokenizer = null, logger = null } = {}) {
    super({
      bankCode: 'SANTANDER',
      supportedCvvModes: [CVV_MODES.FIXED, CVV_MODES.TOKENIZED],
      tokenizer,
      logger,
    });
    this.requires3dsThresholdMxn = 3500;
  }

  validateCardConfiguration(cardMeta, decryptedSecret) {
    const validated = super.validateCardConfiguration(cardMeta, decryptedSecret);
    return {
      ...validated,
      issuerProfile: {
        bank: 'Santander México',
        prefersTokenizedDigitalCard: true,
        supports3ds2: true,
        recommendedCvvMode: CVV_MODES.TOKENIZED,
      },
    };
  }

  classifyGatewayResponse(rawResponse = {}) {
    const base = super.classifyGatewayResponse(rawResponse);
    const code = String(rawResponse.code || '').toLowerCase();
    if (code === 'santander_soft_decline' || code === 'do_not_honor') {
      return {
        paymentStatus: PAYMENT_STATUSES.DECLINED,
        retryable: false,
        allowFallback: true,
        requiresAction: false,
        reason: 'Rechazo preventivo de Santander; elegible para tarjeta de respaldo.',
      };
    }
    return base;
  }
}

class ScotiabankPaymentAdapter extends PaymentAdapter {
  constructor({ tokenizer = null, logger = null } = {}) {
    super({
      bankCode: 'SCOTIABANK',
      supportedCvvModes: [CVV_MODES.FIXED, CVV_MODES.TOKENIZED],
      tokenizer,
      logger,
    });
    this.requires3dsThresholdMxn = 3000;
  }

  validateCardConfiguration(cardMeta, decryptedSecret) {
    const validated = super.validateCardConfiguration(cardMeta, decryptedSecret);
    return {
      ...validated,
      issuerProfile: {
        bank: 'Scotiabank México',
        prefersTokenizedDigitalCard: false,
        supports3ds2: true,
        recommendedCvvMode: CVV_MODES.FIXED,
      },
    };
  }

  classifyGatewayResponse(rawResponse = {}) {
    const base = super.classifyGatewayResponse(rawResponse);
    const code = String(rawResponse.code || '').toLowerCase();
    if (code === 'scotia_pending_verification') {
      return {
        paymentStatus: PAYMENT_STATUSES.PENDING,
        retryable: false,
        allowFallback: false,
        requiresAction: false,
        reason: 'Scotiabank mantiene la autorización en revisión pendiente.',
      };
    }
    return base;
  }
}

class NuPaymentAdapter extends PaymentAdapter {
  constructor({ tokenizer = null, logger = null } = {}) {
    super({
      bankCode: 'NU',
      supportedCvvModes: [CVV_MODES.FIXED, CVV_MODES.TOKENIZED],
      tokenizer,
      logger,
    });
    this.requires3dsThresholdMxn = 5000;
  }

  validateCardConfiguration(cardMeta, decryptedSecret) {
    const validated = super.validateCardConfiguration(cardMeta, decryptedSecret);
    return {
      ...validated,
      issuerProfile: {
        bank: 'Nu México',
        prefersTokenizedDigitalCard: false,
        supports3ds2: true,
        recommendedCvvMode: CVV_MODES.FIXED,
      },
    };
  }

  classifyGatewayResponse(rawResponse = {}) {
    const base = super.classifyGatewayResponse(rawResponse);
    const code = String(rawResponse.code || '').toLowerCase();
    if (code === 'nu_virtual_card_locked' || code === 'insufficient_funds') {
      return {
        paymentStatus: PAYMENT_STATUSES.DECLINED,
        retryable: false,
        allowFallback: true,
        requiresAction: false,
        reason: 'Tarjeta virtual Nu bloqueada o sin límite disponible; elegible para respaldo.',
      };
    }
    return base;
  }
}

class BankAdapterRegistry {
  constructor({ tokenizer = null, logger = null } = {}) {
    const sharedTokenizer = tokenizer || new LocalGatewayTokenizer();
    this.adapters = new Map([
      ['BBVA', new BbvaPaymentAdapter({ tokenizer: sharedTokenizer, logger })],
      ['SANTANDER', new SantanderPaymentAdapter({ tokenizer: sharedTokenizer, logger })],
      ['SCOTIABANK', new ScotiabankPaymentAdapter({ tokenizer: sharedTokenizer, logger })],
      ['NU', new NuPaymentAdapter({ tokenizer: sharedTokenizer, logger })],
    ]);
  }

  getAdapter(bankCode) {
    const normalized = String(bankCode || '').trim().toUpperCase();
    const adapter = this.adapters.get(normalized);
    if (!adapter) {
      throw new ValidationError(
        `Banco no soportado: "${bankCode}". Bancos válidos: ${this.listSupportedBanks().join(', ')}.`
      );
    }
    return adapter;
  }

  listSupportedBanks() {
    return Array.from(this.adapters.keys());
  }
}

class PaymentExecutionCoordinator {
  constructor({ cardService, bankRegistry = null, logger = null }) {
    if (!cardService) {
      throw new ValidationError('PaymentExecutionCoordinator requiere cardService.');
    }
    this.cardService = cardService;
    this.bankRegistry = bankRegistry || new BankAdapterRegistry({ logger });
    this.logger = logger;
  }

  _buildCardChain(primaryCardId, explicitFallbackCardId = null) {
    const primaryCard = this.cardService.getById(primaryCardId);
    if (!primaryCard) {
      throw new NotFoundError(`Tarjeta principal no encontrada: ${primaryCardId}`);
    }

    const chain = [{ card: primaryCard, isFallback: false }];
    const fallbackId = explicitFallbackCardId || primaryCard.fallbackCardId || null;

    if (fallbackId && fallbackId !== primaryCard.id) {
      const fallbackCard = this.cardService.getById(fallbackId);
      if (fallbackCard && fallbackCard.enabled !== false) {
        chain.push({ card: fallbackCard, isFallback: true });
      }
    }

    return chain;
  }

  async resolveCheckoutPayment({
    primaryCardId,
    fallbackCardId = null,
    amountMxn,
    currency = 'MXN',
    idempotencyKey,
    orderRef = null,
    submitAttemptFn,
  }) {
    if (typeof submitAttemptFn !== 'function') {
      throw new ValidationError('resolveCheckoutPayment requiere una función submitAttemptFn.');
    }

    const chain = this._buildCardChain(primaryCardId, fallbackCardId);
    const attempts = [];
    let finalResult = null;

    for (let i = 0; i < chain.length; i += 1) {
      const { card, isFallback } = chain[i];
      const adapter = this.bankRegistry.getAdapter(card.bankCode);
      const attemptKey = `${idempotencyKey}:${isFallback ? 'fallback' : 'primary'}`;
      let decryptedSecret = this.cardService.decryptCardSecret(card.id);

      try {
        const instruction = await adapter.prepareInstruction({
          cardMeta: card,
          decryptedSecret,
          amountMxn,
          currency,
          idempotencyKey: attemptKey,
          orderRef,
        });

        const rawAttemptResult = await submitAttemptFn({
          adapter,
          instruction,
          isFallback,
          attemptIndex: i,
        });

        const classified = adapter.classifyGatewayResponse(rawAttemptResult);
        const attemptSummary = {
          attemptIndex: i,
          cardId: card.id,
          bankCode: card.bankCode,
          cardLast4: card.last4,
          cvvMode: instruction.cvvMode,
          tokenId: instruction.tokenId,
          isFallback,
          paymentStatus: classified.paymentStatus,
          transactionId: rawAttemptResult.transactionId || null,
          authCode: rawAttemptResult.authCode || null,
          reason: classified.reason,
          timestamp: rawAttemptResult.timestamp || new Date().toISOString(),
        };
        attempts.push(attemptSummary);

        finalResult = {
          ...rawAttemptResult,
          paymentStatus: classified.paymentStatus,
          cardUsedId: card.id,
          cardLast4: card.last4,
          bankCode: card.bankCode,
          fallbackUsed: isFallback,
          requiresAction: classified.requiresAction,
          reason: classified.reason,
          attempts,
        };

        // Nunca intentar respaldo si el pago fue aprobado, quedó pendiente o requiere 3DS (evita cobro duplicado)
        if (
          classified.paymentStatus === PAYMENT_STATUSES.APPROVED ||
          classified.paymentStatus === PAYMENT_STATUSES.PENDING ||
          classified.paymentStatus === PAYMENT_STATUSES.PENDING_3DS
        ) {
          return finalResult;
        }

        const hasNextFallback = i + 1 < chain.length;
        if (!classified.allowFallback || !hasNextFallback) {
          return finalResult;
        }

        this.logger?.warn('PaymentExecutionCoordinator', 'payment_primary_declined_switching_fallback', {
          idempotencyKey,
          primaryCardId: card.id,
          primaryBankCode: card.bankCode,
          primaryLast4: card.last4,
          fallbackCardId: chain[i + 1].card.id,
          fallbackBankCode: chain[i + 1].card.bankCode,
          reason: classified.reason,
        });
      } finally {
        if (decryptedSecret && typeof decryptedSecret === 'object') {
          decryptedSecret.pan = null;
          decryptedSecret.cvv = null;
          decryptedSecret.gatewayToken = null;
          decryptedSecret = null;
        }
      }
    }

    return finalResult;
  }
}

module.exports = {
  BbvaPaymentAdapter,
  SantanderPaymentAdapter,
  ScotiabankPaymentAdapter,
  NuPaymentAdapter,
  BankAdapterRegistry,
  PaymentExecutionCoordinator,
};