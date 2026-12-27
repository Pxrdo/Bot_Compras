'use strict';

const {
  ValidationError,
  ConflictError,
  NotFoundError,
  BudgetExceededError,
} = require('../services/ValidationError.cjs');

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function abortableSleep(ms, signal = null) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const abortErr = new Error('Operación cancelada.');
      abortErr.name = 'AbortError';
      abortErr.code = 'TASK_CANCELLED';
      reject(abortErr);
      return;
    }

    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      const abortErr = new Error('Operación cancelada durante espera de reintento.');
      abortErr.name = 'AbortError';
      abortErr.code = 'TASK_CANCELLED';
      reject(abortErr);
    };

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

class RetryPolicy {
  constructor({ maxRetries = 4, baseBackoffMs = 750, maxBackoffMs = 12000, jitterRatio = 0.25, logger = null } = {}) {
    this.maxRetries = maxRetries;
    this.baseBackoffMs = baseBackoffMs;
    this.maxBackoffMs = maxBackoffMs;
    this.jitterRatio = jitterRatio;
    this.logger = logger;
  }

  isRetryableError(err) {
    if (!err) return false;
    if (err.name === 'AbortError' || err.code === 'TASK_CANCELLED') return false;
    if (
      err instanceof ValidationError ||
      err instanceof ConflictError ||
      err instanceof NotFoundError ||
      err instanceof BudgetExceededError
    ) {
      return false;
    }
    if (typeof err.retryable === 'boolean') {
      return err.retryable;
    }
    if (err.code && TRANSIENT_NETWORK_CODES.has(String(err.code).toUpperCase())) {
      return true;
    }
    return false;
  }

  computeDelayMs(attemptNumber, { baseBackoffMs = this.baseBackoffMs, maxBackoffMs = this.maxBackoffMs } = {}) {
    const exponent = Math.max(0, attemptNumber - 1);
    const raw = Math.min(maxBackoffMs, baseBackoffMs * Math.pow(2, exponent));
    const jitterWindow = raw * this.jitterRatio;
    const jitterOffset = (Math.random() * 2 - 1) * jitterWindow;
    return Math.max(50, Math.round(raw + jitterOffset));
  }

  async execute(fn, options = {}) {
    const maxRetries = options.maxRetries !== undefined ? Number(options.maxRetries) : this.maxRetries;
    const baseBackoffMs = options.baseBackoffMs !== undefined ? Number(options.baseBackoffMs) : this.baseBackoffMs;
    const maxBackoffMs = options.maxBackoffMs !== undefined ? Number(options.maxBackoffMs) : this.maxBackoffMs;
    const signal = options.signal || null;
    const onRetry = typeof options.onRetry === 'function' ? options.onRetry : null;
    const context = options.context || {};

    let attempt = 0;
    while (true) {
      if (signal?.aborted) {
        const abortErr = new Error('Tarea cancelada antes de iniciar intento.');
        abortErr.name = 'AbortError';
        abortErr.code = 'TASK_CANCELLED';
        throw abortErr;
      }

      attempt += 1;
      try {
        return await fn(attempt);
      } catch (err) {
        const canRetry = attempt <= maxRetries && this.isRetryableError(err);
        if (!canRetry) {
          throw err;
        }

        const delayMs = this.computeDelayMs(attempt, { baseBackoffMs, maxBackoffMs });
        this.logger?.warn('RetryPolicy', 'retrying_operation', {
          ...context,
          attempt,
          maxRetries,
          delayMs,
          errorCode: err.code || err.name,
          errorMessage: err.message,
        });

        if (onRetry) {
          await onRetry({ attempt, maxRetries, delayMs, error: err });
        }

        await abortableSleep(delayMs, signal);
      }
    }
  }
}

module.exports = {
  RetryPolicy,
  abortableSleep,
};