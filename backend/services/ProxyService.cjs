'use strict';

const net = require('net');
const { ValidationError, NotFoundError, ConflictError } = require('./ValidationError.cjs');

const ALLOWED_PROTOCOLS = new Set(['http', 'https', 'socks5']);

function parseProxyLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return null;

  if (/^(http|https|socks5):\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed);
    return {
      protocol: parsed.protocol.replace(':', '').toLowerCase(),
      host: parsed.hostname,
      port: Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80)),
      username: decodeURIComponent(parsed.username || ''),
      password: decodeURIComponent(parsed.password || ''),
    };
  }

  const parts = trimmed.split(':');
  if (parts.length === 2) {
    return {
      protocol: 'http',
      host: parts[0].trim(),
      port: Number(parts[1]),
      username: '',
      password: '',
    };
  }

  if (parts.length === 4) {
    return {
      protocol: 'http',
      host: parts[0].trim(),
      port: Number(parts[1]),
      username: parts[2].trim(),
      password: parts[3].trim(),
    };
  }

  throw new ValidationError(`Formato de proxy no reconocido: "${trimmed}". Usa host:port, host:port:user:pass o protocol://user:pass@host:port.`);
}

class ProxyService {
  constructor({ proxyDao, logger = null }) {
    if (!proxyDao) {
      throw new ValidationError('ProxyService requiere proxyDao.');
    }
    this.proxyDao = proxyDao;
    this.logger = logger;
  }

  _toSafeProxy(record) {
    if (!record) return null;
    return {
      id: record.id,
      label: record.label,
      protocol: record.protocol,
      host: record.host,
      port: record.port,
      username: record.username || '',
      hasAuth: Boolean(record.username || record.password),
      region: record.region || 'MX',
      enabled: record.enabled !== false,
      status: record.status || 'unknown',
      latencyMs: record.latencyMs ?? null,
      lastCheckedAt: record.lastCheckedAt || null,
      assignedCount: Number(record.assignedCount || 0),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  _validateProxyPayload(payload) {
    const protocol = String(payload.protocol || 'http').trim().toLowerCase();
    if (!ALLOWED_PROTOCOLS.has(protocol)) {
      throw new ValidationError(`Protocolo de proxy inválido: ${protocol}.`);
    }

    const host = String(payload.host || '').trim();
    if (!host) {
      throw new ValidationError('El host del proxy es obligatorio.');
    }

    const port = Number(payload.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new ValidationError('El puerto del proxy debe ser un entero entre 1 y 65535.');
    }

    return {
      label: String(payload.label || `${host}:${port}`).trim(),
      protocol,
      host,
      port,
      username: String(payload.username || '').trim(),
      password: String(payload.password || ''),
      region: String(payload.region || 'MX').trim().toUpperCase(),
      enabled: payload.enabled !== false,
    };
  }

  list() {
    return this.proxyDao.findAll().map((p) => this._toSafeProxy(p));
  }

  getById(id) {
    return this._toSafeProxy(this.proxyDao.findById(id));
  }

  getConnectionConfig(id) {
    if (!id) return null;
    const record = this.proxyDao.findById(id);
    if (!record || record.enabled === false) return null;
    return {
      id: record.id,
      protocol: record.protocol,
      host: record.host,
      port: record.port,
      username: record.username || '',
      password: record.password || '',
    };
  }

  async create(payload = {}) {
    const normalized = this._validateProxyPayload(payload);
    const duplicate = this.proxyDao.findAll(
      (p) => p.host === normalized.host && p.port === normalized.port && p.username === normalized.username
    )[0];

    if (duplicate) {
      throw new ConflictError(`El proxy ${normalized.host}:${normalized.port} ya existe.`);
    }

    const created = await this.proxyDao.insert({
      ...normalized,
      status: 'unknown',
      latencyMs: null,
      lastCheckedAt: null,
      assignedCount: 0,
    });

    this.logger?.info('ProxyService', 'proxy_created', {
      proxyId: created.id,
      host: created.host,
      port: created.port,
      region: created.region,
    });

    return this._toSafeProxy(created);
  }

  async importBulk(rawText, { region = 'MX' } = {}) {
    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      throw new ValidationError('No se recibieron líneas válidas para importar proxies.');
    }

    const created = [];
    const errors = [];

    for (let i = 0; i < lines.length; i += 1) {
      try {
        const parsed = parseProxyLine(lines[i]);
        const record = await this.create({ ...parsed, region });
        created.push(record);
      } catch (err) {
        errors.push({ line: i + 1, raw: lines[i], error: err.message });
      }
    }

    return { created, errors };
  }

  async update(id, patch = {}) {
    const existing = this.proxyDao.findById(id);
    if (!existing) {
      throw new NotFoundError(`Proxy no encontrado: ${id}`);
    }

    const merged = this._validateProxyPayload({
      ...existing,
      ...patch,
      password: patch.password !== undefined ? patch.password : existing.password,
    });

    const updated = await this.proxyDao.update(id, merged);
    return this._toSafeProxy(updated);
  }

  async remove(id) {
    const existing = this.proxyDao.findById(id);
    if (!existing) {
      throw new NotFoundError(`Proxy no encontrado: ${id}`);
    }
    return this.proxyDao.remove(id);
  }

  async checkHealth(id, { timeoutMs = 4000 } = {}) {
    const existing = this.proxyDao.findById(id);
    if (!existing) {
      throw new NotFoundError(`Proxy no encontrado: ${id}`);
    }

    const startedAt = Date.now();
    const probeResult = await new Promise((resolve) => {
      const socket = net.createConnection({ host: existing.host, port: existing.port });
      let settled = false;

      const finish = (ok, errMsg = null) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve({
          ok,
          latencyMs: ok ? Date.now() - startedAt : null,
          error: errMsg,
        });
      };

      socket.setTimeout(timeoutMs);
      socket.once('connect', () => finish(true));
      socket.once('timeout', () => finish(false, 'TCP timeout'));
      socket.once('error', (err) => finish(false, err.message));
    });

    const updated = await this.proxyDao.update(id, {
      status: probeResult.ok ? 'active' : 'unreachable',
      latencyMs: probeResult.latencyMs,
      lastCheckedAt: new Date().toISOString(),
    });

    this.logger?.info('ProxyService', 'proxy_health_checked', {
      proxyId: id,
      status: updated.status,
      latencyMs: updated.latencyMs,
    });

    return this._toSafeProxy(updated);
  }

  pickLeastUsed(excludeIds = []) {
    const excluded = new Set(excludeIds);
    const candidates = this.proxyDao
      .findActive()
      .filter((p) => !excluded.has(p.id))
      .sort((a, b) => Number(a.assignedCount || 0) - Number(b.assignedCount || 0));

    return candidates.length > 0 ? this._toSafeProxy(candidates[0]) : null;
  }
}

module.exports = {
  ProxyService,
  parseProxyLine,
};