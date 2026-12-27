'use strict';

const crypto = require('crypto');
const path = require('path');
const JsonStore = require('../dao/JsonStore.cjs');
const { ValidationError, ConflictError } = require('./ValidationError.cjs');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 60 * 1000;

function hashPassword(password, saltHex = null) {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return {
    salt: salt.toString('hex'),
    hash: derived.toString('hex'),
  };
}

function verifyPasswordHash(password, saltHex, expectedHashHex) {
  const { hash } = hashPassword(password, saltHex);
  const actualBuf = Buffer.from(hash, 'hex');
  const expectedBuf = Buffer.from(expectedHashHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

class AuthService {
  constructor({ dataDir, initialUsername = 'admin', initialPassword = null, logger = null } = {}) {
    if (!dataDir) {
      throw new ValidationError('AuthService requiere dataDir.');
    }
    this.store = new JsonStore(path.join(dataDir, 'auth.json'), { users: [] });
    this.logger = logger;
    this.sessions = new Map();
    this.failedAttempts = new Map();
    this._ensureInitialUser(initialUsername, initialPassword);
  }

  _ensureInitialUser(initialUsername, initialPassword) {
    const state = this.store.readSync();
    if (Array.isArray(state.users) && state.users.length > 0) {
      return;
    }

    const username = String(initialUsername || 'admin').trim().toLowerCase();
    const bootstrapPassword = initialPassword || process.env.APP_BOT_ADMIN_PASSWORD || 'AppBot2026!';
    const { salt, hash } = hashPassword(bootstrapPassword);

    const nextState = {
      users: [
        {
          id: crypto.randomUUID(),
          username,
          role: 'admin',
          salt,
          passwordHash: hash,
          mustChangePassword: !initialPassword && !process.env.APP_BOT_ADMIN_PASSWORD,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    };
    this.store.writeSync(nextState);
  }

  _checkRateLimit(username) {
    const record = this.failedAttempts.get(username);
    if (!record) return;
    if (record.lockedUntil && Date.now() < record.lockedUntil) {
      const remainingSec = Math.ceil((record.lockedUntil - Date.now()) / 1000);
      throw new ValidationError(`Cuenta bloqueada temporalmente por intentos fallidos. Reintenta en ${remainingSec}s.`);
    }
    if (record.lockedUntil && Date.now() >= record.lockedUntil) {
      this.failedAttempts.delete(username);
    }
  }

  _recordFailure(username) {
    const current = this.failedAttempts.get(username) || { count: 0, lockedUntil: null };
    current.count += 1;
    if (current.count >= MAX_FAILED_ATTEMPTS) {
      current.lockedUntil = Date.now() + LOCKOUT_MS;
    }
    this.failedAttempts.set(username, current);
  }

  async login({ username, password } = {}) {
    const normalizedUser = String(username || '').trim().toLowerCase();
    const rawPassword = String(password || '');

    if (!normalizedUser || !rawPassword) {
      throw new ValidationError('Usuario y contraseña requeridos.');
    }

    this._checkRateLimit(normalizedUser);

    const state = this.store.readSync();
    const user = (state.users || []).find((u) => u.username === normalizedUser);
    if (!user || !verifyPasswordHash(rawPassword, user.salt, user.passwordHash)) {
      this._recordFailure(normalizedUser);
      this.logger?.warn('AuthService', 'login_failed', { username: normalizedUser });
      throw new ValidationError('Credenciales inválidas.');
    }

    this.failedAttempts.delete(normalizedUser);
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const safeUser = {
      id: user.id,
      username: user.username,
      role: user.role,
      mustChangePassword: Boolean(user.mustChangePassword),
    };

    this.sessions.set(token, { user: safeUser, expiresAtMs: Date.now() + SESSION_TTL_MS, expiresAt });
    this.logger?.info('AuthService', 'login_succeeded', { username: safeUser.username, role: safeUser.role });

    return {
      token,
      user: safeUser,
      expiresAt,
    };
  }

  verifySession(token) {
    if (!token || typeof token !== 'string') {
      return { valid: false, user: null };
    }
    const session = this.sessions.get(token);
    if (!session) {
      return { valid: false, user: null };
    }
    if (Date.now() > session.expiresAtMs) {
      this.sessions.delete(token);
      return { valid: false, user: null };
    }
    return {
      valid: true,
      user: session.user,
      expiresAt: session.expiresAt,
    };
  }

  logout(token) {
    if (token && this.sessions.has(token)) {
      const session = this.sessions.get(token);
      this.sessions.delete(token);
      this.logger?.info('AuthService', 'logout', { username: session.user.username });
      return true;
    }
    return false;
  }

  async changePassword({ username, currentPassword, newPassword } = {}) {
    const normalizedUser = String(username || '').trim().toLowerCase();
    if (!normalizedUser || !currentPassword || !newPassword) {
      throw new ValidationError('Debes proporcionar usuario, contraseña actual y nueva contraseña.');
    }
    if (String(newPassword).length < 8) {
      throw new ValidationError('La nueva contraseña debe tener al menos 8 caracteres.');
    }
    if (currentPassword === newPassword) {
      throw new ConflictError('La nueva contraseña no puede ser igual a la actual.');
    }

    const updatedUser = await this.store.enqueueMutation((state) => {
      const users = Array.isArray(state.users) ? state.users : [];
      const idx = users.findIndex((u) => u.username === normalizedUser);
      if (idx === -1) {
        throw new ValidationError('Usuario no encontrado.');
      }
      const user = users[idx];
      if (!verifyPasswordHash(currentPassword, user.salt, user.passwordHash)) {
        throw new ValidationError('La contraseña actual es incorrecta.');
      }

      const { salt, hash } = hashPassword(newPassword);
      users[idx] = {
        ...user,
        salt,
        passwordHash: hash,
        mustChangePassword: false,
        updatedAt: new Date().toISOString(),
      };
      return {
        nextState: { users },
        returnValue: {
          id: users[idx].id,
          username: users[idx].username,
          role: users[idx].role,
          mustChangePassword: false,
        },
      };
    });

    for (const [token, session] of this.sessions.entries()) {
      if (session.user.username === normalizedUser) {
        this.sessions.delete(token);
      }
    }

    this.logger?.info('AuthService', 'password_changed', { username: normalizedUser });
    return updatedUser;
  }

  getStatus() {
    const state = this.store.readSync();
    const users = Array.isArray(state.users) ? state.users : [];
    const now = Date.now();
    for (const [token, session] of this.sessions.entries()) {
      if (now > session.expiresAtMs) this.sessions.delete(token);
    }
    return {
      initialized: users.length > 0,
      defaultUsername: users[0]?.username || 'admin',
      activeSessions: this.sessions.size,
    };
  }
}

module.exports = AuthService;