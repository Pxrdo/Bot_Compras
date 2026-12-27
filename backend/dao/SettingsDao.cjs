'use strict';

const path = require('path');
const JsonStore = require('./JsonStore.cjs');

const DEFAULT_SETTINGS = {
  executionMode: 'simulation',
  maxConcurrency: 10,
  maxMemoryMb: 2048,
  warmupLeadSeconds: 120,
  pollIntervalMs: 1200,
  maxRetries: 4,
  baseBackoffMs: 750,
  maxBackoffMs: 12000,
  globalBudgetLimitMxn: 25000,
  perAccountBudgetLimitMxn: 3500,
  maxUnitsPerProduct: 2,
  blockHeavyAssets: true,
  headless: true,
  browserChannel: 'msedge',
  desktopNotifications: true,
  webhookUrl: '',
};

class SettingsDao {
  constructor(dataDir) {
    this.store = new JsonStore(path.join(dataDir, 'settings.json'), DEFAULT_SETTINGS);
  }

  get() {
    return {
      ...DEFAULT_SETTINGS,
      ...this.store.readSync(),
    };
  }

  async update(patch) {
    return this.store.enqueueMutation((current) => {
      const merged = {
        ...DEFAULT_SETTINGS,
        ...current,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      return { nextState: merged, returnValue: merged };
    });
  }
}

module.exports = {
  SettingsDao,
  DEFAULT_SETTINGS,
};