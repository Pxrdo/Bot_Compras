'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, listener) {
  if (typeof listener !== 'function') {
    return () => {};
  }
  const wrapped = (_event, payload) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const api = Object.freeze({
  auth: {
    status: () => ipcRenderer.invoke('auth:status'),
    login: (credentials) => ipcRenderer.invoke('auth:login', credentials),
    verify: (token) => ipcRenderer.invoke('auth:verify', token),
    logout: (token) => ipcRenderer.invoke('auth:logout', token),
    changePassword: (payload) => ipcRenderer.invoke('auth:change-password', payload),
  },
  profiles: {
    list: () => ipcRenderer.invoke('profiles:list'),
    get: (id) => ipcRenderer.invoke('profiles:get', id),
    create: (payload) => ipcRenderer.invoke('profiles:create', payload),
    bulkCreate: (list) => ipcRenderer.invoke('profiles:bulk-create', list),
    update: (id, patch) => ipcRenderer.invoke('profiles:update', { id, patch }),
    assignResources: (id, resources) => ipcRenderer.invoke('profiles:assign-resources', { id, ...resources }),
    remove: (id) => ipcRenderer.invoke('profiles:delete', id),
  },
  cards: {
    list: () => ipcRenderer.invoke('cards:list'),
    get: (id) => ipcRenderer.invoke('cards:get', id),
    supportedBanks: () => ipcRenderer.invoke('cards:supported-banks'),
    create: (payload) => ipcRenderer.invoke('cards:create', payload),
    update: (id, patch) => ipcRenderer.invoke('cards:update', { id, patch }),
    remove: (id) => ipcRenderer.invoke('cards:delete', id),
    rotateVault: () => ipcRenderer.invoke('cards:rotate-vault'),
  },
  proxies: {
    list: () => ipcRenderer.invoke('proxies:list'),
    get: (id) => ipcRenderer.invoke('proxies:get', id),
    create: (payload) => ipcRenderer.invoke('proxies:create', payload),
    importBulk: (rawText, region = 'MX') => ipcRenderer.invoke('proxies:import-bulk', { rawText, region }),
    update: (id, patch) => ipcRenderer.invoke('proxies:update', { id, patch }),
    remove: (id) => ipcRenderer.invoke('proxies:delete', id),
    checkHealth: (id, timeoutMs = 4000) => ipcRenderer.invoke('proxies:check-health', { id, timeoutMs }),
  },
  tasks: {
    list: () => ipcRenderer.invoke('tasks:list'),
    get: (id) => ipcRenderer.invoke('tasks:get', id),
    create: (payload) => ipcRenderer.invoke('tasks:create', payload),
    createBatch: (payload) => ipcRenderer.invoke('tasks:create-batch', payload),
    update: (id, patch) => ipcRenderer.invoke('tasks:update', { id, patch }),
    remove: (id) => ipcRenderer.invoke('tasks:delete', id),
    start: (id, ignoreSchedule = false) => ipcRenderer.invoke('tasks:start', { id, ignoreSchedule }),
    startMany: (taskIds, ignoreSchedule = false) =>
      ipcRenderer.invoke('tasks:start-many', { taskIds, ignoreSchedule }),
    startAll: (options = {}) => ipcRenderer.invoke('tasks:start-all', options),
    stop: (id) => ipcRenderer.invoke('tasks:stop', id),
    stopAll: () => ipcRenderer.invoke('tasks:stop-all'),
    warmup: (taskIds) => ipcRenderer.invoke('tasks:warmup', taskIds),
    engineStatus: () => ipcRenderer.invoke('engine:status'),
  },
  orders: {
    list: (filter = {}) => ipcRenderer.invoke('orders:list', filter),
    summary: () => ipcRenderer.invoke('orders:summary'),
    exportCsv: () => ipcRenderer.invoke('orders:export-csv'),
  },
  history: {
    list: (filter = {}) => ipcRenderer.invoke('history:list', filter),
    clear: () => ipcRenderer.invoke('history:clear'),
    recentLogs: (limit = 200) => ipcRenderer.invoke('logs:recent', limit),
    recentNotifications: (limit = 50) => ipcRenderer.invoke('notifications:recent', limit),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    defaults: () => ipcRenderer.invoke('settings:defaults'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
    reset: () => ipcRenderer.invoke('settings:reset'),
  },
  events: {
    onTaskUpdated: (cb) => subscribe('events:task-updated', cb),
    onEngineMetrics: (cb) => subscribe('events:engine-metrics', cb),
    onLogEntry: (cb) => subscribe('events:log-entry', cb),
    onNotification: (cb) => subscribe('events:notification', cb),
  },
});

contextBridge.exposeInMainWorld('api', api);