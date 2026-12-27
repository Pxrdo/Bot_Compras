'use strict';

const { ValidationError } = require('../services/ValidationError.cjs');
const { DEFAULT_SETTINGS } = require('../dao/SettingsDao.cjs');
const { registerControllerMap } = require('./ipc.cjs');

const ALLOWED_MODES = new Set(['simulation', 'live']);
const ALLOWED_CHANNELS = new Set(['msedge', 'chrome', 'chromium', '']);

function validateSettingsPatch(patch = {}) {
  if (!patch || typeof patch !== 'object') {
    throw new ValidationError('Configuración inválida.');
  }

  const sanitized = {};

  if (patch.executionMode !== undefined) {
    const mode = String(patch.executionMode).trim().toLowerCase();
    if (!ALLOWED_MODES.has(mode)) {
      throw new ValidationError(`executionMode inválido: "${mode}". Usa "simulation" o "live".`);
    }
    sanitized.executionMode = mode;
  }

  const intRanges = [
    ['maxConcurrency', 1, 50],
    ['maxMemoryMb', 256, 32768],
    ['warmupLeadSeconds', 0, 3600],
    ['pollIntervalMs', 100, 60000],
    ['maxRetries', 0, 15],
    ['baseBackoffMs', 50, 30000],
    ['maxBackoffMs', 100, 120000],
    ['maxUnitsPerProduct', 0, 100],
  ];

  for (const [key, min, max] of intRanges) {
    if (patch[key] !== undefined) {
      const value = Number(patch[key]);
      if (!Number.isInteger(value) || value < min || value > max) {
        throw new ValidationError(`${key} debe ser un entero entre ${min} y ${max}.`);
      }
      sanitized[key] = value;
    }
  }

  const budgetFields = ['globalBudgetLimitMxn', 'perAccountBudgetLimitMxn'];
  for (const key of budgetFields) {
    if (patch[key] !== undefined) {
      const value = Number(patch[key]);
      if (!Number.isFinite(value) || value < 0) {
        throw new ValidationError(`${key} debe ser un número mayor o igual a 0.`);
      }
      sanitized[key] = Number(value.toFixed(2));
    }
  }

  if (patch.blockHeavyAssets !== undefined) {
    sanitized.blockHeavyAssets = Boolean(patch.blockHeavyAssets);
  }
  if (patch.headless !== undefined) {
    sanitized.headless = Boolean(patch.headless);
  }
  if (patch.desktopNotifications !== undefined) {
    sanitized.desktopNotifications = Boolean(patch.desktopNotifications);
  }
  if (patch.browserChannel !== undefined) {
    const channel = String(patch.browserChannel || '').trim().toLowerCase();
    if (!ALLOWED_CHANNELS.has(channel)) {
      throw new ValidationError('browserChannel debe ser msedge, chrome, chromium o vacío.');
    }
    sanitized.browserChannel = channel;
  }
  if (patch.webhookUrl !== undefined) {
    const url = String(patch.webhookUrl || '').trim();
    if (url && !/^https?:\/\//i.test(url)) {
      throw new ValidationError('webhookUrl debe iniciar con http:// o https://');
    }
    sanitized.webhookUrl = url;
  }

  return sanitized;
}

function registerSettingsController(ipcMain, { settingsDao, orchestrator = null, logger = null }) {
  registerControllerMap(
    ipcMain,
    {
      'settings:get': () => settingsDao.get(),
      'settings:defaults': () => ({ ...DEFAULT_SETTINGS }),
      'settings:update': async (_event, patch) => {
        const cleanPatch = validateSettingsPatch(patch);
        const updated = await settingsDao.update(cleanPatch);
        logger?.info('SettingsController', 'settings_updated', { keys: Object.keys(cleanPatch) });
        if (orchestrator) {
          orchestrator.emit('engine:metrics', orchestrator.getEngineStatus());
        }
        return updated;
      },
      'settings:reset': async () => {
        const reset = await settingsDao.update({ ...DEFAULT_SETTINGS });
        logger?.info('SettingsController', 'settings_reset', {});
        return reset;
      },
    },
    { logger }
  );
}

module.exports = {
  registerSettingsController,
  validateSettingsPatch,
};