'use strict';

const { ValidationError, ConflictError, NotFoundError } = require('./ValidationError.cjs');
const { isValidLuhn, detectCardBrand } = require('./CardVault.cjs');
const { CVV_MODES, TOKEN_MODES, validateExpiry } = require('../adapters/payment/PaymentAdapter.cjs');
const { BankAdapterRegistry } = require('../adapters/payment/BankAdapters.cjs');

class CardService {
  constructor({ cardDao, cardVault, bankRegistry = null, logger = null }) {
    if (!cardDao || !cardVault) {
      throw new ValidationError('CardService requiere cardDao y cardVault.');
    }
    this.cardDao = cardDao;
    this.cardVault = cardVault;
    this.bankRegistry = bankRegistry || new BankAdapterRegistry({ logger });
    this.logger = logger;
  }

  _toSafeCard(record) {
    if (!record) return null;
    return {
      id: record.id,
      alias: record.alias,
      bankCode: record.bankCode,
      brand: record.brand,
      last4: record.last4,
      maskedNumber: `**** **** **** ${record.last4}`,
      holderName: record.holderName,
      expMonth: record.expMonth,
      expYear: record.expYear,
      cvvMode: record.cvvMode,
      tokenMode: record.tokenMode,
      hasGatewayToken: Boolean(record.hasGatewayToken),
      fallbackCardId: record.fallbackCardId || null,
      enabled: record.enabled !== false,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  _validateFallbackCard(cardId, fallbackCardId) {
    if (!fallbackCardId) return null;
    if (cardId && fallbackCardId === cardId) {
      throw new ValidationError('Una tarjeta no puede ser su propia tarjeta de respaldo.');
    }
    const target = this.cardDao.findById(fallbackCardId);
    if (!target) {
      throw new NotFoundError(`Tarjeta de respaldo no encontrada: ${fallbackCardId}`);
    }
    if (cardId && target.fallbackCardId === cardId) {
      throw new ConflictError('Referencia circular detectada entre tarjeta principal y tarjeta de respaldo.');
    }
    return target.id;
  }

  list() {
    return this.cardDao.findAll().map((c) => this._toSafeCard(c));
  }

  getById(id) {
    const found = this.cardDao.findById(id);
    return this._toSafeCard(found);
  }

  listSupportedBanks() {
    return this.bankRegistry.listSupportedBanks();
  }

  async create(payload = {}) {
    const bankCode = String(payload.bankCode || '').trim().toUpperCase();
    const adapter = this.bankRegistry.getAdapter(bankCode);

    const holderName = String(payload.holderName || '').trim();
    if (!holderName) {
      throw new ValidationError('El nombre del titular de la tarjeta es obligatorio.');
    }

    const expiryCheck = validateExpiry(payload.expMonth, payload.expYear);
    if (!expiryCheck.valid) {
      throw new ValidationError(expiryCheck.reason, { field: 'expiry' });
    }

    const panDigits = String(payload.pan || payload.cardNumber || '').replace(/\D/g, '');
    const cvvDigits = String(payload.cvv || '').replace(/\D/g, '');
    const gatewayToken = String(payload.gatewayToken || '').trim();
    const cvvMode = payload.cvvMode || (gatewayToken ? CVV_MODES.TOKENIZED : CVV_MODES.FIXED);
    const tokenMode =
      payload.tokenMode || (gatewayToken ? TOKEN_MODES.GATEWAY_TOKEN : TOKEN_MODES.VAULT_PAN);

    if (!gatewayToken && !isValidLuhn(panDigits)) {
      throw new ValidationError('Número de tarjeta inválido (fallo de verificación Luhn).', { field: 'pan' });
    }

    const last4 = panDigits ? panDigits.slice(-4) : String(payload.last4 || '').replace(/\D/g, '').slice(-4);
    if (last4.length !== 4) {
      throw new ValidationError('Se requieren los últimos 4 dígitos de la tarjeta.');
    }

    const brand = payload.brand || (panDigits ? detectCardBrand(panDigits) : 'Other');
    const secretPayload = {
      pan: panDigits || null,
      cvv: cvvDigits || null,
      gatewayToken: gatewayToken || null,
    };

    const draftMeta = {
      bankCode,
      brand,
      last4,
      holderName,
      expMonth: expiryCheck.expMonth,
      expYear: expiryCheck.expYear,
      cvvMode,
      tokenMode,
    };

    adapter.validateCardConfiguration(draftMeta, secretPayload);

    const fingerprintSource = panDigits || `${bankCode}:${gatewayToken}`;
    const fingerprint = this.cardVault.fingerprintCard(fingerprintSource);
    const duplicate = this.cardDao.findByFingerprint(fingerprint);
    if (duplicate) {
      throw new ConflictError(`La tarjeta terminación ${last4} ya está registrada en la bóveda.`);
    }

    const fallbackCardId = this._validateFallbackCard(null, payload.fallbackCardId || null);
    const encryptedSecret = this.cardVault.encryptSecret(secretPayload);

    const created = await this.cardDao.insert({
      alias: String(payload.alias || `${bankCode} •••• ${last4}`).trim(),
      bankCode,
      brand,
      last4,
      holderName,
      expMonth: expiryCheck.expMonth,
      expYear: expiryCheck.expYear,
      cvvMode,
      tokenMode,
      hasGatewayToken: Boolean(gatewayToken),
      fallbackCardId,
      enabled: payload.enabled !== false,
      fingerprint,
      encryptedSecret,
    });

    this.logger?.info('CardService', 'card_created', {
      cardId: created.id,
      bankCode: created.bankCode,
      brand: created.brand,
      last4: created.last4,
      cvvMode: created.cvvMode,
      fallbackCardId: created.fallbackCardId,
    });

    return this._toSafeCard(created);
  }

  async update(id, patch = {}) {
    const existing = this.cardDao.findById(id);
    if (!existing) {
      throw new NotFoundError(`Tarjeta no encontrada: ${id}`);
    }

    const nextBankCode = patch.bankCode ? String(patch.bankCode).trim().toUpperCase() : existing.bankCode;
    const adapter = this.bankRegistry.getAdapter(nextBankCode);

    const nextExpMonth = patch.expMonth !== undefined ? patch.expMonth : existing.expMonth;
    const nextExpYear = patch.expYear !== undefined ? patch.expYear : existing.expYear;
    const expiryCheck = validateExpiry(nextExpMonth, nextExpYear);
    if (!expiryCheck.valid) {
      throw new ValidationError(expiryCheck.reason, { field: 'expiry' });
    }

    const currentSecret = this.cardVault.decryptSecret(existing.encryptedSecret);
    const nextSecret = {
      pan: patch.pan !== undefined ? String(patch.pan).replace(/\D/g, '') || null : currentSecret.pan,
      cvv: patch.cvv !== undefined ? String(patch.cvv).replace(/\D/g, '') || null : currentSecret.cvv,
      gatewayToken:
        patch.gatewayToken !== undefined
          ? String(patch.gatewayToken || '').trim() || null
          : currentSecret.gatewayToken,
    };

    const nextCvvMode = patch.cvvMode || existing.cvvMode;
    const nextTokenMode = patch.tokenMode || existing.tokenMode;
    const nextLast4 = nextSecret.pan ? nextSecret.pan.slice(-4) : existing.last4;
    const nextBrand = nextSecret.pan ? detectCardBrand(nextSecret.pan) : existing.brand;
    const nextHolderName =
      patch.holderName !== undefined ? String(patch.holderName).trim() : existing.holderName;

    if (!nextHolderName) {
      throw new ValidationError('El nombre del titular no puede quedar vacío.');
    }

    const candidateMeta = {
      ...existing,
      bankCode: nextBankCode,
      brand: nextBrand,
      last4: nextLast4,
      holderName: nextHolderName,
      expMonth: expiryCheck.expMonth,
      expYear: expiryCheck.expYear,
      cvvMode: nextCvvMode,
      tokenMode: nextTokenMode,
    };

    adapter.validateCardConfiguration(candidateMeta, nextSecret);

    const fallbackCardId =
      patch.fallbackCardId !== undefined
        ? this._validateFallbackCard(id, patch.fallbackCardId || null)
        : existing.fallbackCardId;

    const fingerprintSource = nextSecret.pan || `${nextBankCode}:${nextSecret.gatewayToken}`;
    const nextFingerprint = this.cardVault.fingerprintCard(fingerprintSource);
    const existingByFp = this.cardDao.findByFingerprint(nextFingerprint);
    if (existingByFp && existingByFp.id !== id) {
      throw new ConflictError(`Ya existe otra tarjeta registrada con la misma numeración (${nextLast4}).`);
    }

    const nextEncryptedSecret = this.cardVault.encryptSecret(nextSecret);

    const updated = await this.cardDao.update(id, {
      alias: patch.alias !== undefined ? String(patch.alias).trim() : existing.alias,
      bankCode: nextBankCode,
      brand: nextBrand,
      last4: nextLast4,
      holderName: nextHolderName,
      expMonth: expiryCheck.expMonth,
      expYear: expiryCheck.expYear,
      cvvMode: nextCvvMode,
      tokenMode: nextTokenMode,
      hasGatewayToken: Boolean(nextSecret.gatewayToken),
      fallbackCardId,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
      fingerprint: nextFingerprint,
      encryptedSecret: nextEncryptedSecret,
    });

    this.logger?.info('CardService', 'card_updated', {
      cardId: updated.id,
      bankCode: updated.bankCode,
      last4: updated.last4,
      cvvMode: updated.cvvMode,
      enabled: updated.enabled,
    });

    return this._toSafeCard(updated);
  }

  async remove(id) {
    const existing = this.cardDao.findById(id);
    if (!existing) {
      throw new NotFoundError(`Tarjeta no encontrada: ${id}`);
    }

    // Limpia referencias de fallback que apuntaban a la tarjeta eliminada
    const dependents = this.cardDao.findAll((c) => c.fallbackCardId === id);
    for (const dep of dependents) {
      await this.cardDao.update(dep.id, { fallbackCardId: null });
    }

    const removed = await this.cardDao.remove(id);
    this.logger?.info('CardService', 'card_removed', { cardId: id, last4: existing.last4 });
    return removed;
  }

  decryptCardSecret(id) {
    const existing = this.cardDao.findById(id);
    if (!existing) {
      throw new NotFoundError(`Tarjeta no encontrada para descifrado: ${id}`);
    }
    if (existing.enabled === false) {
      throw new ValidationError(`La tarjeta ${existing.alias} está deshabilitada.`);
    }
    return this.cardVault.decryptSecret(existing.encryptedSecret);
  }

  async rotateVaultKey() {
    const allCards = this.cardDao.findAll();
    const reencrypted = this.cardVault.rotateMasterKey(
      allCards.map((c) => ({ id: c.id, encryptedSecret: c.encryptedSecret }))
    );

    const byId = new Map(reencrypted.map((item) => [item.id, item]));
    const updatedList = allCards.map((card) => {
      const updatedCrypto = byId.get(card.id);
      return {
        ...card,
        encryptedSecret: updatedCrypto.encryptedSecret,
        fingerprint: updatedCrypto.fingerprint || card.fingerprint,
        updatedAt: new Date().toISOString(),
      };
    });

    await this.cardDao.replaceAll(updatedList);
    this.logger?.info('CardService', 'vault_key_rotated', { cardsReencrypted: updatedList.length });
    return { rotatedCount: updatedList.length };
  }
}

module.exports = CardService;