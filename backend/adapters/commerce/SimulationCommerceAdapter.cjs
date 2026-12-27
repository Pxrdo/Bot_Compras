'use strict';

const crypto = require('crypto');
const { CommerceError, ValidationError } = require('../../services/ValidationError.cjs');
const { CommerceAdapter, COMMERCE_STAGES } = require('./CommerceAdapter.cjs');
const { PAYMENT_STATUSES } = require('../payment/PaymentAdapter.cjs');

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class SimulationCommerceAdapter extends CommerceAdapter {
  constructor({
    logger = null,
    defaultLatencyMs = 40,
    defaultUnitPriceMxn = 1299,
    scenarioResolver = null,
  } = {}) {
    super({ logger });
    this.defaultLatencyMs = defaultLatencyMs;
    this.defaultUnitPriceMxn = defaultUnitPriceMxn;
    this.scenarioResolver = scenarioResolver;
    this.activeSessions = new Map();
    this.productAttempts = new Map();
  }

  get mode() {
    return 'simulation';
  }

  _resolveScenario(context) {
    if (typeof this.scenarioResolver === 'function') {
      return this.scenarioResolver(context) || {};
    }
    return {};
  }

  async createSession({ sessionKey, profile, proxy = null }) {
    if (!sessionKey) {
      throw new ValidationError('createSession requiere sessionKey.');
    }

    if (this.activeSessions.has(sessionKey)) {
      return this.activeSessions.get(sessionKey);
    }

    const session = {
      sessionKey,
      profileId: profile?.id || null,
      proxyId: proxy?.id || null,
      createdAt: new Date().toISOString(),
      warmedAt: null,
      authenticated: false,
      simulated: true,
    };

    this.activeSessions.set(sessionKey, session);
    return session;
  }

  async warmupSession(session, { targetUrl }) {
    if (!session) {
      throw new CommerceError('Sesión inválida en modo simulación.', {
        code: 'INVALID_SESSION',
        retryable: true,
        stage: COMMERCE_STAGES.WARMUP,
      });
    }

    await delay(Math.min(this.defaultLatencyMs, 25));
    session.warmedAt = new Date().toISOString();
    session.authenticated = true;

    this.logger?.debug('SimulationCommerceAdapter', 'session_warmed', {
      sessionKey: session.sessionKey,
      targetUrl,
    });

    return {
      sessionKey: session.sessionKey,
      warmedAt: session.warmedAt,
      authenticated: true,
    };
  }

  async checkAvailability(session, { productUrl, variantId = null, quantity = 1, task = null }) {
    if (!session) {
      throw new CommerceError('Sesión inválida en checkAvailability.', {
        code: 'INVALID_SESSION',
        retryable: true,
        stage: COMMERCE_STAGES.AVAILABILITY,
      });
    }

    const attemptKey = `${session.sessionKey}:${productUrl}`;
    const attemptCount = (this.productAttempts.get(attemptKey) || 0) + 1;
    this.productAttempts.set(attemptKey, attemptCount);

    const scenario = this._resolveScenario({
      stage: COMMERCE_STAGES.AVAILABILITY,
      session,
      productUrl,
      variantId,
      quantity,
      task,
      attemptCount,
    });

    const latency = Number.isFinite(scenario.latencyMs) ? scenario.latencyMs : this.defaultLatencyMs;
    if (latency > 0) await delay(latency);

    if (scenario.transientError) {
      throw new CommerceError(scenario.transientError.message || 'Error transitorio simulado de comercio.', {
        code: scenario.transientError.code || 'SIMULATED_TRANSIENT_ERROR',
        retryable: true,
        stage: COMMERCE_STAGES.AVAILABILITY,
      });
    }

    const available = scenario.available !== undefined ? Boolean(scenario.available) : true;
    const unitPriceMxn = Number(scenario.unitPriceMxn || task?.unitPriceMxn || this.defaultUnitPriceMxn);

    return {
      available,
      productTitle: scenario.productTitle || task?.productName || 'Collector Edition Drop (Simulación)',
      variantId: String(scenario.variantId || variantId || 'sim-variant-001'),
      unitPriceMxn,
      currency: 'MXN',
      requestedQuantity: quantity,
      rawStatus: available ? 'in_stock' : 'out_of_stock',
    };
  }

  async executeCheckout(session, { task, profile, paymentContext, idempotencyKey }) {
    const { quantity, normalizedRfc } = this.validateCheckoutInput({
      task,
      profile,
      paymentContext,
      idempotencyKey,
    });

    const availability = await this.checkAvailability(session, {
      productUrl: task.productUrl,
      variantId: task.variantId,
      quantity,
      task,
    });

    if (!availability.available) {
      throw new CommerceError('Producto agotado en simulación.', {
        code: 'OUT_OF_STOCK',
        retryable: true,
        stage: COMMERCE_STAGES.AVAILABILITY,
      });
    }

    const totalAmount = Number((availability.unitPriceMxn * quantity).toFixed(2));

    const paymentOutcome = await paymentContext.resolveCheckoutPayment({
      primaryCardId: task.cardId || profile.cardId,
      fallbackCardId: task.fallbackCardId || profile.fallbackCardId || null,
      amountMxn: totalAmount,
      currency: availability.currency,
      idempotencyKey,
      orderRef: `${task.id}:${availability.variantId}`,
      submitAttemptFn: async ({ adapter, instruction, isFallback, attemptIndex }) => {
        const scenario = this._resolveScenario({
          stage: COMMERCE_STAGES.PAYMENT,
          session,
          task,
          profile,
          normalizedRfc,
          instruction,
          isFallback,
          attemptIndex,
          totalAmount,
        });

        const latency = Number.isFinite(scenario.latencyMs) ? scenario.latencyMs : this.defaultLatencyMs;
        if (latency > 0) await delay(latency);

        const simulationOutcome = scenario.paymentOutcome || { status: PAYMENT_STATUSES.APPROVED };
        const authResult = await adapter.authorizeSimulated({
          instruction,
          simulationOutcome,
        });

        const orderHash = crypto
          .createHash('sha256')
          .update(`${idempotencyKey}:${instruction.cardId}`)
          .digest('hex')
          .slice(0, 8)
          .toUpperCase();

        return {
          ...authResult,
          status: authResult.paymentStatus,
          orderId: authResult.paymentStatus === PAYMENT_STATUSES.APPROVED ? `SIM-${orderHash}` : null,
          confirmationCode: authResult.paymentStatus === PAYMENT_STATUSES.APPROVED ? `CONF-${orderHash}` : null,
          receiptUrl:
            authResult.paymentStatus === PAYMENT_STATUSES.APPROVED
              ? `https://simulation.local/orders/SIM-${orderHash}`
              : null,
        };
      },
    });

    return this.normalizeOrderResult({
      ...paymentOutcome,
      totalAmount,
      currency: availability.currency,
      shippingMethod: task.shippingMethod || 'express_mx',
    });
  }

  async closeSession(session) {
    if (session?.sessionKey) {
      this.activeSessions.delete(session.sessionKey);
    }
  }

  async closeAll() {
    this.activeSessions.clear();
    this.productAttempts.clear();
  }
}

module.exports = SimulationCommerceAdapter;