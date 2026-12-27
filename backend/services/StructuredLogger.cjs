'use strict';

const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const SENSITIVE_KEY_PATTERN = /(pan|cardnumber|cvv|cvc|securitycode|password|pass|secret|token|authorization|cookie|privatekey|masterkey)/i;
const PAN_VALUE_PATTERN = /\b(?:\d[ -]*?){13,19}\b/g;

function sanitizeValue(value, depth = 0) {
  if (depth > 6) return '[MAX_DEPTH]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return value.replace(PAN_VALUE_PATTERN, (match) => {
      const digits = match.replace(/\D/g, '');
      if (digits.length < 13 || digits.length > 19) return match;
      return `****-****-****-${digits.slice(-4)}`;
    });
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }

  if (typeof value === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = sanitizeValue(v, depth + 1);
      }
    }
    return clean;
  }

  return value;
}

class StructuredLogger extends EventEmitter {
  constructor({ logDir, maxFileBytes = 5 * 1024 * 1024, maxFiles = 5, maxBufferEntries = 500 } = {}) {
    super();
    this.logDir = logDir;
    this.maxFileBytes = maxFileBytes;
    this.maxFiles = maxFiles;
    this.maxBufferEntries = maxBufferEntries;
    this.recentEntries = [];

    if (this.logDir) {
      fs.mkdirSync(this.logDir, { recursive: true });
      this.logFilePath = path.join(this.logDir, 'app-bot.jsonl');
    } else {
      this.logFilePath = null;
    }
  }

  _rotateIfNeeded() {
    if (!this.logFilePath || !fs.existsSync(this.logFilePath)) return;
    const stats = fs.statSync(this.logFilePath);
    if (stats.size < this.maxFileBytes) return;

    for (let i = this.maxFiles - 1; i >= 1; i -= 1) {
      const older = `${this.logFilePath}.${i}`;
      const next = `${this.logFilePath}.${i + 1}`;
      if (fs.existsSync(older)) {
        if (i + 1 > this.maxFiles) {
          fs.unlinkSync(older);
        } else {
          fs.renameSync(older, next);
        }
      }
    }
    fs.renameSync(this.logFilePath, `${this.logFilePath}.1`);
  }

  log(level, component, event, meta = {}) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      component,
      event,
      meta: sanitizeValue(meta),
    };

    this.recentEntries.push(entry);
    if (this.recentEntries.length > this.maxBufferEntries) {
      this.recentEntries.shift();
    }

    if (this.logFilePath) {
      try {
        this._rotateIfNeeded();
        fs.appendFileSync(this.logFilePath, `${JSON.stringify(entry)}\n`, 'utf8');
      } catch (err) {
        process.stderr.write(`[StructuredLogger] Write failure: ${err.message}\n`);
      }
    }

    this.emit('log', entry);
    return entry;
  }

  debug(component, event, meta) {
    return this.log('debug', component, event, meta);
  }

  info(component, event, meta) {
    return this.log('info', component, event, meta);
  }

  warn(component, event, meta) {
    return this.log('warn', component, event, meta);
  }

  error(component, event, meta) {
    return this.log('error', component, event, meta);
  }

  getRecent(limit = 200) {
    const safeLimit = Math.max(1, Math.min(limit, this.maxBufferEntries));
    return this.recentEntries.slice(-safeLimit);
  }
}

module.exports = {
  StructuredLogger,
  sanitizeValue,
};