'use strict';

const { CommerceError, ValidationError } = require('../../services/ValidationError.cjs');
const { CommerceAdapter, COMMERCE_STAGES } = require('./CommerceAdapter.cjs');
const { PAYMENT_STATUSES } = require('../payment/PaymentAdapter.cjs');

const BLOCKED_RESOURCE_TYPES = new Set(['image', 'media', 'font']);

function normalizeProductJsonUrl(productUrl) {
  const parsed = new URL(productUrl);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (cleanPath.endsWith('.js') || cleanPath.endsWith('.json')) {
    return `${parsed.origin}${cleanPath}`;
  }
  return `${parsed.origin}${cleanPath}.js`;
}

function buildProxyConfig(proxy) {
  if (!proxy || !proxy.host || !proxy.port) return undefined;
  const protocol = proxy.protocol || 'http';
  const config = {
    server: `${protocol}://${proxy.host}:${proxy.port}`,
  };
  if (proxy.username) config.username = String(proxy.username);
  if (proxy.password) config.password = String(proxy.password);
  return config;
}

class ShopifyPlaywrightAdapter extends CommerceAdapter {
  constructor({ logger = null, playwrightLoader = null } = {}) {
    super({ logger });
    this.playwrightLoader = playwrightLoader || (() => require('playwright-core'));
    this.browser = null;
    this.browserLaunchPromise = null;
    this.activeSessions = new Map();
  }

  get mode() {
    return 'live';
  }

  async _ensureBrowser(settings = {}) {
    if (this.browser && this.browser.isConnected()) {
      return this.browser;
    }

    if (this.browserLaunchPromise) {
      return this.browserLaunchPromise;
    }

    this.browserLaunchPromise = (async () => {
      let playwright;
      try {
        playwright = this.playwrightLoader();
      } catch (err) {
        throw new CommerceError(`No se pudo cargar playwright-core: ${err.message}`, {
          code: 'PLAYWRIGHT_UNAVAILABLE',
          retryable: false,
          stage: COMMERCE_STAGES.SESSION,
        });
      }

      const launchOptions = {
        headless: settings.headless !== false,
        args: [
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--no-first-run',
          '--disable-background-networking',
          '--disable-renderer-backgrounding',
        ],
      };

      if (settings.executablePath) {
        launchOptions.executablePath = settings.executablePath;
      } else if (settings.browserChannel) {
        launchOptions.channel = settings.browserChannel;
      }

      const launched = await playwright.chromium.launch(launchOptions);
      launched.on('disconnected', () => {
        this.browser = null;
        this.activeSessions.clear();
      });

      this.browser = launched;
      this.logger?.info('ShopifyPlaywrightAdapter', 'browser_launched', {
        headless: launchOptions.headless,
        channel: launchOptions.channel || 'custom',
      });
      return launched;
    })();

    try {
      return await this.browserLaunchPromise;
    } finally {
      this.browserLaunchPromise = null;
    }
  }

  async createSession({ sessionKey, profile, proxy = null, settings = {} }) {
    if (!sessionKey) {
      throw new ValidationError('createSession requiere sessionKey.');
    }

    if (this.activeSessions.has(sessionKey)) {
      return this.activeSessions.get(sessionKey);
    }

    const browser = await this._ensureBrowser(settings);
    const context = await browser.newContext({
      locale: 'es-MX',
      timezoneId: 'America/Mexico_City',
      viewport: { width: 1280, height: 800 },
      proxy: buildProxyConfig(proxy),
      ignoreHTTPSErrors: false,
    });

    if (settings.blockHeavyAssets !== false) {
      await context.route('**/*', async (route) => {
        try {
          if (BLOCKED_RESOURCE_TYPES.has(route.request().resourceType())) {
            await route.abort();
          } else {
            await route.continue();
          }
        } catch {
          // Contexto cerrado durante petición en vuelo
        }
      });
    }

    const page = await context.newPage();
    page.setDefaultTimeout(Number(settings.pageTimeoutMs || 15000));

    const session = {
      sessionKey,
      profileId: profile?.id || null,
      context,
      page,
      proxyId: proxy?.id || null,
      createdAt: new Date().toISOString(),
      warmedAt: null,
      authenticated: false,
    };

    this.activeSessions.set(sessionKey, session);
    this.logger?.info('ShopifyPlaywrightAdapter', 'session_created', {
      sessionKey,
      profileId: session.profileId,
      proxyId: session.proxyId,
      blockHeavyAssets: settings.blockHeavyAssets !== false,
    });

    return session;
  }

  async warmupSession(session, { targetUrl, profile = null }) {
    if (!session || !session.page) {
      throw new CommerceError('Sesión Playwright inválida para pre-calentamiento.', {
        code: 'INVALID_SESSION',
        retryable: true,
        stage: COMMERCE_STAGES.WARMUP,
      });
    }

    const origin = new URL(targetUrl).origin;
    await session.page.goto(origin, { waitUntil: 'domcontentloaded' });

    if (profile?.storeAccountEmail && profile?.storeAccountPassword) {
      const loginUrl = `${origin}/account/login`;
      await session.page.goto(loginUrl, { waitUntil: 'domcontentloaded' });

      const emailInput = session.page.locator('input[type="email"], input[name="customer[email]"]').first();
      const passInput = session.page.locator('input[type="password"], input[name="customer[password]"]').first();

      if ((await emailInput.count()) > 0 && (await passInput.count()) > 0) {
        await emailInput.fill(profile.storeAccountEmail);
        await passInput.fill(profile.storeAccountPassword);
        const submitBtn = session.page.locator('button[type="submit"], input[type="submit"]').first();
        if ((await submitBtn.count()) > 0) {
          await Promise.allSettled([
            session.page.waitForLoadState('domcontentloaded'),
            submitBtn.click(),
          ]);
        }
        session.authenticated = !session.page.url().includes('/account/login');
      }
    }

    session.warmedAt = new Date().toISOString();
    this.logger?.info('ShopifyPlaywrightAdapter', 'session_warmed', {
      sessionKey: session.sessionKey,
      origin,
      authenticated: session.authenticated,
    });

    return {
      sessionKey: session.sessionKey,
      warmedAt: session.warmedAt,
      authenticated: session.authenticated,
    };
  }

  async checkAvailability(session, { productUrl, variantId = null, quantity = 1 }) {
    if (!session || !session.context) {
      throw new CommerceError('Sesión inválida al consultar disponibilidad.', {
        code: 'INVALID_SESSION',
        retryable: true,
        stage: COMMERCE_STAGES.AVAILABILITY,
      });
    }

    const jsonUrl = normalizeProductJsonUrl(productUrl);
    const response = await session.context.request.get(jsonUrl, {
      headers: { Accept: 'application/json' },
      timeout: 10000,
    });

    if (response.status() === 429 || response.status() >= 500) {
      throw new CommerceError(`Respuesta temporal del comercio (${response.status()}).`, {
        code: 'STOREFRONT_RATE_OR_SERVER_ERROR',
        retryable: true,
        stage: COMMERCE_STAGES.AVAILABILITY,
        details: { status: response.status() },
      });
    }

    if (!response.ok()) {
      return {
        available: false,
        productTitle: null,
        variantId: variantId || null,
        unitPriceMxn: 0,
        currency: 'MXN',
        requestedQuantity: quantity,
        rawStatus: `http_${response.status()}`,
      };
    }

    const payload = await response.json();
    const variants = Array.isArray(payload.variants) ? payload.variants : [];
    const selectedVariant = variantId
      ? variants.find((v) => String(v.id) === String(variantId))
      : variants.find((v) => v.available) || variants[0];

    if (!selectedVariant) {
      return {
        available: false,
        productTitle: payload.title || null,
        variantId: variantId || null,
        unitPriceMxn: 0,
        currency: 'MXN',
        requestedQuantity: quantity,
        rawStatus: 'variant_not_found',
      };
    }

    const rawPrice = Number(selectedVariant.price || payload.price || 0);
    const unitPriceMxn = rawPrice > 10000 ? rawPrice / 100 : rawPrice;

    return {
      available: Boolean(selectedVariant.available),
      productTitle: payload.title || 'Producto',
      variantId: String(selectedVariant.id),
      unitPriceMxn,
      currency: 'MXN',
      requestedQuantity: quantity,
      rawStatus: selectedVariant.available ? 'in_stock' : 'out_of_stock',
    };
  }

  async _fillFirstMatching(page, selectors, value) {
    if (value === null || value === undefined || value === '') return false;
    for (const selector of selectors) {
      const locator = page.locator(selector).first();
      if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) {
        await locator.fill(String(value));
        return true;
      }
    }
    return false;
  }

  async _fillCheckoutShippingAndRfc(page, profile, normalizedRfc) {
    const addr = profile.shippingAddress;
    await this._fillFirstMatching(page, ['input[name="email"]', 'input[type="email"]'], profile.email);
    await this._fillFirstMatching(page, ['input[name="firstName"]', 'input[autocomplete="shipping given-name"]'], addr.firstName);
    await this._fillFirstMatching(page, ['input[name="lastName"]', 'input[autocomplete="shipping family-name"]'], addr.lastName);
    await this._fillFirstMatching(page, ['input[name="address1"]', 'input[autocomplete="shipping address-line1"]'], addr.address1);
    await this._fillFirstMatching(page, ['input[name="address2"]', 'input[autocomplete="shipping address-line2"]'], addr.address2 || '');
    await this._fillFirstMatching(page, ['input[name="postalCode"]', 'input[autocomplete="shipping postal-code"]'], addr.postalCode);
    await this._fillFirstMatching(page, ['input[name="city"]', 'input[autocomplete="shipping address-level2"]'], addr.city);
    await this._fillFirstMatching(page, ['input[name="phone"]', 'input[type="tel"]'], addr.phone);

    const stateSelect = page.locator('select[name="zone"], select[autocomplete="shipping address-level1"]').first();
    if ((await stateSelect.count()) > 0) {
      await stateSelect.selectOption({ label: addr.state }).catch(async () => {
        await stateSelect.selectOption(addr.state).catch(() => {});
      });
    }

    await this._fillFirstMatching(
      page,
      [
        'input[name*="rfc" i]',
        'input[id*="rfc" i]',
        'input[name*="tax" i]',
        'input[placeholder*="RFC" i]',
        'input[autocomplete="tax-id"]',
      ],
      normalizedRfc
    );
  }

  async _selectShippingMethod(page, preferredMethod = 'standard') {
    const shippingRadios = page.locator('input[type="radio"][name*="shipping" i], fieldset input[type="radio"]');
    const count = await shippingRadios.count();
    if (count === 0) return preferredMethod;

    const normalizedPref = String(preferredMethod || '').toLowerCase();
    for (let i = 0; i < count; i += 1) {
      const radio = shippingRadios.nth(i);
      const labelText = await radio.evaluate((el) => (el.closest('label') || el.parentElement)?.textContent || '').catch(() => '');
      if (normalizedPref && labelText.toLowerCase().includes(normalizedPref)) {
        await radio.check().catch(() => {});
        return labelText.trim() || preferredMethod;
      }
    }

    await shippingRadios.first().check().catch(() => {});
    return preferredMethod;
  }

  async _fillPaymentFramesAndSubmit(page, instruction) {
    const creds = instruction.checkoutCredentials || {};
    const expFormatted = `${instruction.expMonth}/${String(instruction.expYear).slice(-2)}`;

    const fillInFrames = async (selectorList, value) => {
      if (!value) return false;
      for (const frame of page.frames()) {
        for (const selector of selectorList) {
          const input = frame.locator(selector).first();
          if ((await input.count().catch(() => 0)) > 0) {
            const visible = await input.isVisible().catch(() => false);
            if (visible) {
              await input.fill(String(value));
              return true;
            }
          }
        }
      }
      return false;
    };

    if (creds.pan) {
      await fillInFrames(['input[name="number"]', 'input[autocomplete="cc-number"]', 'input[id*="number"]'], creds.pan);
    }
    await fillInFrames(['input[name="name"]', 'input[autocomplete="cc-name"]'], instruction.holderName);
    await fillInFrames(['input[name="expiry"]', 'input[autocomplete="cc-exp"]'], expFormatted);
    if (creds.cvv) {
      await fillInFrames(
        ['input[name="verification_value"]', 'input[autocomplete="cc-csc"]', 'input[id*="verification"]'],
        creds.cvv
      );
    }

    const payButton = page.locator('button#checkout-pay-button, button[type="submit"]:has-text("Pagar"), button[type="submit"]:has-text("Pay now")').first();
    if ((await payButton.count()) === 0) {
      throw new CommerceError('No se encontró el botón final de pago en checkout.', {
        code: 'PAY_BUTTON_NOT_FOUND',
        retryable: true,
        stage: COMMERCE_STAGES.PAYMENT,
      });
    }

    await Promise.allSettled([
      page.waitForLoadState('networkidle', { timeout: 15000 }),
      payButton.click(),
    ]);
  }

  async _detectPostPaymentState(page) {
    const currentUrl = page.url();
    const bodyText = await page.locator('body').innerText().catch(() => '');
    const lowerUrl = currentUrl.toLowerCase();
    const lowerText = bodyText.toLowerCase();

    if (
      lowerUrl.includes('/thank-you') ||
      lowerUrl.includes('/thank_you') ||
      lowerUrl.includes('/orders/') ||
      lowerText.includes('confirmation #') ||
      lowerText.includes('confirmación #')
    ) {
      const codeMatch = bodyText.match(/(?:Confirmation|Confirmación|Order|Pedido)\s*#?\s*([A-Z0-9-]{5,20})/i);
      return {
        status: PAYMENT_STATUSES.APPROVED,
        orderId: codeMatch ? codeMatch[1] : `ORD-${Date.now()}`,
        confirmationCode: codeMatch ? codeMatch[1] : null,
        receiptUrl: currentUrl,
        message: 'Orden confirmada en checkout.',
      };
    }

    const has3dsIframe = (await page.locator('iframe[src*="3ds" i], iframe[src*="challenge" i], iframe[src*="acs" i]').count().catch(() => 0)) > 0;
    if (has3dsIframe || lowerUrl.includes('3ds') || lowerUrl.includes('authenticate') || lowerText.includes('3d secure')) {
      return {
        status: PAYMENT_STATUSES.PENDING_3DS,
        actionUrl: currentUrl,
        message: 'El emisor presentó desafío 3D Secure pendiente de autenticación.',
      };
    }

    if (lowerUrl.includes('/processing') || lowerText.includes('processing your order') || lowerText.includes('procesando tu pedido')) {
      return {
        status: PAYMENT_STATUSES.PENDING,
        receiptUrl: currentUrl,
        message: 'Pago en procesamiento pendiente de confirmación final.',
      };
    }

    const errorBanner = await page
      .locator('[role="alert"], .notice--error, [data-banner-type="error"]')
      .first()
      .innerText()
      .catch(() => '');

    return {
      status: PAYMENT_STATUSES.DECLINED,
      code: 'checkout_payment_declined',
      message: errorBanner.trim() || 'El comercio rechazó el método de pago.',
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
    });

    if (!availability.available) {
      throw new CommerceError('Producto sin disponibilidad al momento del checkout.', {
        code: 'OUT_OF_STOCK',
        retryable: true,
        stage: COMMERCE_STAGES.AVAILABILITY,
      });
    }

    const origin = new URL(task.productUrl).origin;
    const addResp = await session.context.request.post(`${origin}/cart/add.js`, {
      data: {
        items: [{ id: Number(availability.variantId), quantity }],
      },
      headers: {
        'Content-Type': 'application/json',
        'X-Idempotency-Key': idempotencyKey,
      },
    });

    if (!addResp.ok()) {
      throw new CommerceError(`Error al agregar al carrito (${addResp.status()}).`, {
        code: 'CART_ADD_FAILED',
        retryable: true,
        stage: COMMERCE_STAGES.CART,
      });
    }

    await session.page.goto(`${origin}/checkout`, { waitUntil: 'domcontentloaded' });
    await this._fillCheckoutShippingAndRfc(session.page, profile, normalizedRfc);

    const continueBtn = session.page.locator('button[type="submit"]:has-text("Continuar"), button[type="submit"]:has-text("Continue")').first();
    if ((await continueBtn.count()) > 0 && (await continueBtn.isVisible().catch(() => false))) {
      await Promise.allSettled([
        session.page.waitForLoadState('domcontentloaded'),
        continueBtn.click(),
      ]);
    }

    const selectedShippingMethod = await this._selectShippingMethod(session.page, task.shippingMethod);
    const totalAmount = Number((availability.unitPriceMxn * quantity).toFixed(2));

    const paymentOutcome = await paymentContext.resolveCheckoutPayment({
      primaryCardId: task.cardId || profile.cardId,
      fallbackCardId: task.fallbackCardId || profile.fallbackCardId || null,
      amountMxn: totalAmount,
      currency: availability.currency,
      idempotencyKey,
      orderRef: `${task.id}:${availability.variantId}`,
      submitAttemptFn: async ({ instruction }) => {
        await this._fillPaymentFramesAndSubmit(session.page, instruction);
        return this._detectPostPaymentState(session.page);
      },
    });

    return this.normalizeOrderResult({
      ...paymentOutcome,
      totalAmount,
      currency: availability.currency,
      shippingMethod: selectedShippingMethod,
    });
  }

  async closeSession(session) {
    if (!session) return;
    const key = session.sessionKey;
    try {
      if (session.page && !session.page.isClosed()) {
        await session.page.close();
      }
      if (session.context) {
        await session.context.close();
      }
    } finally {
      if (key) {
        this.activeSessions.delete(key);
      }
    }
  }

  async closeAll() {
    const sessions = Array.from(this.activeSessions.values());
    await Promise.allSettled(sessions.map((s) => this.closeSession(s)));
    this.activeSessions.clear();

    if (this.browser) {
      const target = this.browser;
      this.browser = null;
      await target.close().catch(() => {});
    }
  }
}

module.exports = ShopifyPlaywrightAdapter;