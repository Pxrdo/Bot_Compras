'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ValidationError } = require('./ValidationError.cjs');

const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const SALT_LENGTH = 16;
const CURRENT_VERSION = 2;

function isValidLuhn(cardNumber) {
  const digits = String(cardNumber || '').replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function detectCardBrand(cardNumber) {
  const digits = String(cardNumber || '').replace(/\D/g, '');
  if (/^4\d{12}(\d{3})?(\d{3})?$/.test(digits)) return 'Visa';
  if (/^(5[1-5]\d{14}|2(2[2-9]\d{12}|[3-6]\d{13}|7[01]\d{12}|720\d{12}))$/.test(digits)) return 'Mastercard';
  if (/^3[47]\d{13}$/.test(digits)) return 'Amex';
  return 'Other';
}

function resolveElectronSafeStorage() {
  try {
    const electron = require('electron');
    if (electron && electron.safeStorage && electron.safeStorage.isEncryptionAvailable()) {
      return electron.safeStorage;
    }
  } catch {
    return null;
  }
  return null;
}

class CardVault {
  constructor({ storageDir, masterPassphrase = null, safeStorageProvider = null } = {}) {
    if (!storageDir) {
      throw new ValidationError('CardVault requiere storageDir para almacenar llaves de cifrado.');
    }
    this.storageDir = storageDir;
    fs.mkdirSync(this.storageDir, { recursive: true });
    this.keyFilePath = path.join(this.storageDir, 'vault.master.key');
    this.safeStorage = safeStorageProvider || resolveElectronSafeStorage();
    this.masterPassphrase = masterPassphrase || process.env.APP_BOT_VAULT_SECRET || null;
    this.masterKey = this._loadOrCreateMasterKey();
  }

  _loadOrCreateMasterKey() {
    if (this.masterPassphrase) {
      const saltPath = path.join(this.storageDir, 'vault.kdf.salt');
      let salt;
      if (fs.existsSync(saltPath)) {
        salt = fs.readFileSync(saltPath);
      } else {
        salt = crypto.randomBytes(SALT_LENGTH);
        fs.writeFileSync(saltPath, salt, { mode: 0o600 });
      }
      return crypto.scryptSync(this.masterPassphrase, salt, KEY_LENGTH, { N: 16384, r: 8, p: 1 });
    }

    if (fs.existsSync(this.keyFilePath)) {
      const raw = JSON.parse(fs.readFileSync(this.keyFilePath, 'utf8'));
      if (raw.mode === 'electron-safe-storage') {
        if (!this.safeStorage) {
          throw new ValidationError('La bóveda fue cifrada con Electron safeStorage y no está disponible en este proceso.');
        }
        const decryptedHex = this.safeStorage.decryptString(Buffer.from(raw.payload, 'base64'));
        return Buffer.from(decryptedHex, 'hex');
      }
      if (raw.mode === 'local-keyfile') {
        return Buffer.from(raw.payload, 'base64');
      }
      throw new ValidationError('Formato de llave maestra de bóveda no soportado.');
    }

    const generatedKey = crypto.randomBytes(KEY_LENGTH);
    let filePayload;
    if (this.safeStorage) {
      const encrypted = this.safeStorage.encryptString(generatedKey.toString('hex'));
      filePayload = {
        mode: 'electron-safe-storage',
        createdAt: new Date().toISOString(),
        payload: encrypted.toString('base64'),
      };
    } else {
      filePayload = {
        mode: 'local-keyfile',
        createdAt: new Date().toISOString(),
        payload: generatedKey.toString('base64'),
      };
    }

    fs.writeFileSync(this.keyFilePath, JSON.stringify(filePayload, null, 2), { mode: 0o600 });
    return generatedKey;
  }

  _deriveRecordKey(salt) {
    return crypto.hkdfSync('sha256', this.masterKey, salt, Buffer.from('app-bot-card-vault-v2'), KEY_LENGTH);
  }

  encryptSecret(plainObject) {
    if (!plainObject || typeof plainObject !== 'object') {
      throw new ValidationError('El contenido a cifrar debe ser un objeto válido.');
    }

    const salt = crypto.randomBytes(SALT_LENGTH);
    const iv = crypto.randomBytes(IV_LENGTH);
    const derivedKey = Buffer.from(this._deriveRecordKey(salt));
    const plaintextBuffer = Buffer.from(JSON.stringify(plainObject), 'utf8');

    try {
      const cipher = crypto.createCipheriv(ALGORITHM, derivedKey, iv, { authTagLength: AUTH_TAG_LENGTH });
      const encrypted = Buffer.concat([cipher.update(plaintextBuffer), cipher.final()]);
      const authTag = cipher.getAuthTag();

      return {
        v: CURRENT_VERSION,
        alg: ALGORITHM,
        salt: salt.toString('base64'),
        iv: iv.toString('base64'),
        tag: authTag.toString('base64'),
        data: encrypted.toString('base64'),
      };
    } finally {
      derivedKey.fill(0);
      plaintextBuffer.fill(0);
    }
  }

  decryptSecret(envelope) {
    if (!envelope || typeof envelope !== 'object' || !envelope.data || !envelope.iv || !envelope.tag || !envelope.salt) {
      throw new ValidationError('Sobre cifrado inválido o incompleto.');
    }

    const salt = Buffer.from(envelope.salt, 'base64');
    const iv = Buffer.from(envelope.iv, 'base64');
    const authTag = Buffer.from(envelope.tag, 'base64');
    const ciphertext = Buffer.from(envelope.data, 'base64');
    const derivedKey = Buffer.from(this._deriveRecordKey(salt));
    let decrypted = null;

    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, derivedKey, iv, { authTagLength: AUTH_TAG_LENGTH });
      decipher.setAuthTag(authTag);
      decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return JSON.parse(decrypted.toString('utf8'));
    } catch {
      throw new ValidationError('Fallo de integridad o clave incorrecta al descifrar la tarjeta.');
    } finally {
      derivedKey.fill(0);
      if (decrypted) decrypted.fill(0);
    }
  }

  fingerprintCard(cardNumber) {
    const digits = String(cardNumber || '').replace(/\D/g, '');
    return crypto.createHmac('sha256', this.masterKey).update(digits).digest('hex');
  }

  rotateMasterKey(envelopes = []) {
    const decryptedRecords = envelopes.map((item) => ({
      id: item.id,
      secret: this.decryptSecret(item.encryptedSecret),
    }));

    const oldKey = this.masterKey;
    const newKey = crypto.randomBytes(KEY_LENGTH);
    this.masterKey = newKey;

    if (!this.masterPassphrase) {
      let filePayload;
      if (this.safeStorage) {
        filePayload = {
          mode: 'electron-safe-storage',
          rotatedAt: new Date().toISOString(),
          payload: this.safeStorage.encryptString(newKey.toString('hex')).toString('base64'),
        };
      } else {
        filePayload = {
          mode: 'local-keyfile',
          rotatedAt: new Date().toISOString(),
          payload: newKey.toString('base64'),
        };
      }
      fs.writeFileSync(this.keyFilePath, JSON.stringify(filePayload, null, 2), { mode: 0o600 });
    }

    const reencrypted = decryptedRecords.map((item) => ({
      id: item.id,
      encryptedSecret: this.encryptSecret(item.secret),
      fingerprint: item.secret.pan ? this.fingerprintCard(item.secret.pan) : null,
    }));

    oldKey.fill(0);
    return reencrypted;
  }

  destroy() {
    if (this.masterKey) {
      this.masterKey.fill(0);
    }
  }
}

module.exports = {
  CardVault,
  isValidLuhn,
  detectCardBrand,
};