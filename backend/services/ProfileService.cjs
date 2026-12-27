'use strict';

const { ValidationError, ConflictError, NotFoundError } = require('./ValidationError.cjs');
const { validateMexicanRfc } = require('../adapters/commerce/CommerceAdapter.cjs');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MX_POSTAL_CODE_REGEX = /^\d{5}$/;

function normalizeAddress(addr = {}, label = 'envío') {
  const firstName = String(addr.firstName || '').trim();
  const lastName = String(addr.lastName || '').trim();
  const address1 = String(addr.address1 || '').trim();
  const address2 = String(addr.address2 || '').trim();
  const neighborhood = String(addr.neighborhood || '').trim();
  const city = String(addr.city || '').trim();
  const state = String(addr.state || '').trim();
  const postalCode = String(addr.postalCode || '').trim();
  const country = String(addr.country || 'MX').trim().toUpperCase();
  const phone = String(addr.phone || '').trim();

  const required = [
    ['firstName', firstName],
    ['lastName', lastName],
    ['address1', address1],
    ['city', city],
    ['state', state],
    ['postalCode', postalCode],
    ['phone', phone],
  ];

  const missing = required.filter(([, val]) => !val).map(([key]) => key);
  if (missing.length > 0) {
    throw new ValidationError(`Faltan campos obligatorios en dirección de ${label}: ${missing.join(', ')}.`, {
      missingFields: missing,
    });
  }

  if (country === 'MX' && !MX_POSTAL_CODE_REGEX.test(postalCode)) {
    throw new ValidationError(`Código postal mexicano inválido en dirección de ${label} (debe tener 5 dígitos).`, {
      field: 'postalCode',
    });
  }

  return {
    firstName,
    lastName,
    address1,
    address2,
    neighborhood,
    city,
    state,
    postalCode,
    country,
    phone,
  };
}

class ProfileService {
  constructor({ profileDao, cardService = null, proxyService = null, cardVault = null, logger = null }) {
    if (!profileDao) {
      throw new ValidationError('ProfileService requiere profileDao.');
    }
    this.profileDao = profileDao;
    this.cardService = cardService;
    this.proxyService = proxyService;
    this.cardVault = cardVault;
    this.logger = logger;
  }

  _toSafeProfile(record) {
    if (!record) return null;
    return {
      id: record.id,
      name: record.name,
      email: record.email,
      rfc: record.rfc,
      taxRegime: record.taxRegime || '616',
      cfdiUse: record.cfdiUse || 'G03',
      membership: record.membership || 'Sin Membresía',
      shippingAddress: record.shippingAddress,
      billingAddress: record.billingAddress || record.shippingAddress,
      sameAsShipping: record.sameAsShipping !== false,
      cardId: record.cardId || null,
      fallbackCardId: record.fallbackCardId || null,
      proxyId: record.proxyId || null,
      budgetLimitMxn: record.budgetLimitMxn ?? null,
      hasStoreCredentials: Boolean(record.storeAccountEmail && record.encryptedStoreAuth),
      storeAccountEmail: record.storeAccountEmail || '',
      enabled: record.enabled !== false,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  _validateLinkedResources({ cardId, fallbackCardId, proxyId }) {
    if (cardId && this.cardService && !this.cardService.getById(cardId)) {
      throw new NotFoundError(`Tarjeta principal no encontrada: ${cardId}`);
    }
    if (fallbackCardId) {
      if (cardId && fallbackCardId === cardId) {
        throw new ValidationError('La tarjeta de respaldo no puede ser la misma que la principal.');
      }
      if (this.cardService && !this.cardService.getById(fallbackCardId)) {
        throw new NotFoundError(`Tarjeta de respaldo no encontrada: ${fallbackCardId}`);
      }
    }
    if (proxyId && this.proxyService && !this.proxyService.getById(proxyId)) {
      throw new NotFoundError(`Proxy no encontrado: ${proxyId}`);
    }
  }

  list() {
    return this.profileDao.findAll().map((p) => this._toSafeProfile(p));
  }

  getById(id) {
    return this._toSafeProfile(this.profileDao.findById(id));
  }

  getRuntimeProfile(id) {
    const raw = this.profileDao.findById(id);
    if (!raw) {
      throw new NotFoundError(`Perfil no encontrado: ${id}`);
    }

    let storeAccountPassword = null;
    if (raw.encryptedStoreAuth && this.cardVault) {
      const decrypted = this.cardVault.decryptSecret(raw.encryptedStoreAuth);
      storeAccountPassword = decrypted.password || null;
    }

    return {
      ...this._toSafeProfile(raw),
      storeAccountPassword,
    };
  }

  async create(payload = {}) {
    const email = String(payload.email || '').trim().toLowerCase();
    if (!EMAIL_REGEX.test(email)) {
      throw new ValidationError('Correo electrónico de perfil inválido.', { field: 'email' });
    }

    const existing = this.profileDao.findByEmail(email);
    if (existing) {
      throw new ConflictError(`Ya existe un perfil registrado con el correo ${email}.`);
    }

    const rfcCheck = validateMexicanRfc(payload.rfc);
    if (!rfcCheck.valid) {
      throw new ValidationError(rfcCheck.reason, { field: 'rfc' });
    }

    const shippingAddress = normalizeAddress(payload.shippingAddress, 'envío');
    const sameAsShipping = payload.sameAsShipping !== false;
    const billingAddress = sameAsShipping
      ? shippingAddress
      : normalizeAddress(payload.billingAddress, 'facturación');

    const cardId = payload.cardId || null;
    const fallbackCardId = payload.fallbackCardId || null;
    const proxyId = payload.proxyId || null;
    this._validateLinkedResources({ cardId, fallbackCardId, proxyId });

    let budgetLimitMxn = null;
    if (payload.budgetLimitMxn !== undefined && payload.budgetLimitMxn !== null && payload.budgetLimitMxn !== '') {
      budgetLimitMxn = Number(payload.budgetLimitMxn);
      if (!Number.isFinite(budgetLimitMxn) || budgetLimitMxn <= 0) {
        throw new ValidationError('budgetLimitMxn debe ser un número positivo.');
      }
    }

    const storeAccountEmail = String(payload.storeAccountEmail || email).trim().toLowerCase();
    let encryptedStoreAuth = null;
    if (payload.storeAccountPassword) {
      if (!this.cardVault) {
        throw new ValidationError('CardVault no está configurado para cifrar credenciales de tienda.');
      }
      encryptedStoreAuth = this.cardVault.encryptSecret({
        password: String(payload.storeAccountPassword),
      });
    }

    const created = await this.profileDao.insert({
      name: String(payload.name || `${shippingAddress.firstName} ${shippingAddress.lastName}`).trim(),
      email,
      rfc: rfcCheck.normalized,
      taxRegime: String(payload.taxRegime || '616').trim(),
      cfdiUse: String(payload.cfdiUse || 'G03').trim(),
      membership: String(payload.membership || 'Sin Membresía').trim(),
      shippingAddress,
      billingAddress,
      sameAsShipping,
      cardId,
      fallbackCardId,
      proxyId,
      budgetLimitMxn,
      storeAccountEmail,
      encryptedStoreAuth,
      enabled: payload.enabled !== false,
    });

    this.logger?.info('ProfileService', 'profile_created', {
      profileId: created.id,
      email: created.email,
      cardId: created.cardId,
      proxyId: created.proxyId,
    });

    return this._toSafeProfile(created);
  }

  async bulkCreate(profilesList = []) {
    if (!Array.isArray(profilesList) || profilesList.length === 0) {
      throw new ValidationError('bulkCreate requiere un arreglo no vacío de perfiles.');
    }

    const created = [];
    const errors = [];

    for (let i = 0; i < profilesList.length; i += 1) {
      try {
        const profile = await this.create(profilesList[i]);
        created.push(profile);
      } catch (err) {
        errors.push({ index: i, email: profilesList[i]?.email || null, error: err.message });
      }
    }

    return { created, errors };
  }

  async update(id, patch = {}) {
    const existing = this.profileDao.findById(id);
    if (!existing) {
      throw new NotFoundError(`Perfil no encontrado: ${id}`);
    }

    let nextEmail = existing.email;
    if (patch.email !== undefined) {
      nextEmail = String(patch.email).trim().toLowerCase();
      if (!EMAIL_REGEX.test(nextEmail)) {
        throw new ValidationError('Correo electrónico inválido.', { field: 'email' });
      }
      const dup = this.profileDao.findByEmail(nextEmail);
      if (dup && dup.id !== id) {
        throw new ConflictError(`Ya existe otro perfil con el correo ${nextEmail}.`);
      }
    }

    let nextRfc = existing.rfc;
    if (patch.rfc !== undefined) {
      const rfcCheck = validateMexicanRfc(patch.rfc);
      if (!rfcCheck.valid) {
        throw new ValidationError(rfcCheck.reason, { field: 'rfc' });
      }
      nextRfc = rfcCheck.normalized;
    }

    const nextShipping = patch.shippingAddress
      ? normalizeAddress({ ...existing.shippingAddress, ...patch.shippingAddress }, 'envío')
      : existing.shippingAddress;

    const nextSameAsShipping =
      patch.sameAsShipping !== undefined ? Boolean(patch.sameAsShipping) : existing.sameAsShipping !== false;
    const nextBilling = nextSameAsShipping
      ? nextShipping
      : patch.billingAddress
        ? normalizeAddress({ ...(existing.billingAddress || {}), ...patch.billingAddress }, 'facturación')
        : existing.billingAddress || nextShipping;

    const nextCardId = patch.cardId !== undefined ? patch.cardId || null : existing.cardId;
    const nextFallbackCardId =
      patch.fallbackCardId !== undefined ? patch.fallbackCardId || null : existing.fallbackCardId;
    const nextProxyId = patch.proxyId !== undefined ? patch.proxyId || null : existing.proxyId;

    this._validateLinkedResources({
      cardId: nextCardId,
      fallbackCardId: nextFallbackCardId,
      proxyId: nextProxyId,
    });

    let nextEncryptedStoreAuth = existing.encryptedStoreAuth || null;
    if (patch.storeAccountPassword) {
      if (!this.cardVault) {
        throw new ValidationError('CardVault no está configurado para cifrar credenciales.');
      }
      nextEncryptedStoreAuth = this.cardVault.encryptSecret({
        password: String(patch.storeAccountPassword),
      });
    }

    const updated = await this.profileDao.update(id, {
      name: patch.name !== undefined ? String(patch.name).trim() : existing.name,
      email: nextEmail,
      rfc: nextRfc,
      taxRegime: patch.taxRegime !== undefined ? String(patch.taxRegime).trim() : existing.taxRegime,
      cfdiUse: patch.cfdiUse !== undefined ? String(patch.cfdiUse).trim() : existing.cfdiUse,
      membership: patch.membership !== undefined ? String(patch.membership).trim() : existing.membership,
      shippingAddress: nextShipping,
      billingAddress: nextBilling,
      sameAsShipping: nextSameAsShipping,
      cardId: nextCardId,
      fallbackCardId: nextFallbackCardId,
      proxyId: nextProxyId,
      budgetLimitMxn:
        patch.budgetLimitMxn !== undefined
          ? patch.budgetLimitMxn === null || patch.budgetLimitMxn === ''
            ? null
            : Number(patch.budgetLimitMxn)
          : existing.budgetLimitMxn,
      storeAccountEmail:
        patch.storeAccountEmail !== undefined
          ? String(patch.storeAccountEmail).trim().toLowerCase()
          : existing.storeAccountEmail,
      encryptedStoreAuth: nextEncryptedStoreAuth,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
    });

    this.logger?.info('ProfileService', 'profile_updated', { profileId: updated.id });
    return this._toSafeProfile(updated);
  }

  async assignResources(id, { cardId, fallbackCardId, proxyId } = {}) {
    return this.update(id, { cardId, fallbackCardId, proxyId });
  }

  async remove(id) {
    const existing = this.profileDao.findById(id);
    if (!existing) {
      throw new NotFoundError(`Perfil no encontrado: ${id}`);
    }
    const removed = await this.profileDao.remove(id);
    this.logger?.info('ProfileService', 'profile_removed', { profileId: id });
    return removed;
  }
}

module.exports = ProfileService;