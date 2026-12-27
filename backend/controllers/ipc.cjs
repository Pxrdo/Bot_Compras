'use strict';

const { AppError } = require('../services/ValidationError.cjs');
const { sanitizeValue } = require('../services/StructuredLogger.cjs');

function serializeError(err) {
  if (err instanceof AppError) {
    return err.toJSON();
  }
  return {
    name: err?.name || 'Error',
    code: err?.code || 'INTERNAL_ERROR',
    message: err?.message || 'Error interno inesperado en el backend.',
    statusCode: Number(err?.statusCode || 500),
    retryable: Boolean(err?.retryable),
    details: err?.details ? sanitizeValue(err.details) : null,
  };
}

function registerIpcHandler(ipcMain, channel, handler, { logger = null } = {}) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') {
    throw new Error('registerIpcHandler requiere una instancia válida de ipcMain.');
  }

  ipcMain.removeHandler?.(channel);
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      const data = await handler(event, ...args);
      return { ok: true, data };
    } catch (err) {
      const serialized = serializeError(err);
      logger?.warn('IPC', 'handler_error', {
        channel,
        code: serialized.code,
        message: serialized.message,
      });
      return { ok: false, error: serialized };
    }
  });
}

function registerControllerMap(ipcMain, handlersMap, options = {}) {
  for (const [channel, handler] of Object.entries(handlersMap)) {
    registerIpcHandler(ipcMain, channel, handler, options);
  }
}

module.exports = {
  serializeError,
  registerIpcHandler,
  registerControllerMap,
};