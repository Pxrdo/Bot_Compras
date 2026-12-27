'use strict';

const registerAuthController = require('./AuthController.cjs');
const registerProfileController = require('./ProfileController.cjs');
const registerCardController = require('./CardController.cjs');
const registerProxyController = require('./ProxyController.cjs');
const registerTaskController = require('./TaskController.cjs');
const registerOrderController = require('./OrderController.cjs');
const registerHistoryController = require('./HistoryController.cjs');
const { registerSettingsController } = require('./SettingsController.cjs');

function registerAllControllers(ipcMain, runtime) {
  registerAuthController(ipcMain, {
    authService: runtime.authService,
    logger: runtime.logger,
  });
  registerProfileController(ipcMain, {
    profileService: runtime.profileService,
    logger: runtime.logger,
  });
  registerCardController(ipcMain, {
    cardService: runtime.cardService,
    logger: runtime.logger,
  });
  registerProxyController(ipcMain, {
    proxyService: runtime.proxyService,
    logger: runtime.logger,
  });
  registerTaskController(ipcMain, {
    orchestrator: runtime.orchestrator,
    logger: runtime.logger,
  });
  registerOrderController(ipcMain, {
    orderDao: runtime.orderDao,
    logger: runtime.logger,
  });
  registerHistoryController(ipcMain, {
    historyDao: runtime.historyDao,
    logger: runtime.logger,
    notificationService: runtime.notificationService,
  });
  registerSettingsController(ipcMain, {
    settingsDao: runtime.settingsDao,
    orchestrator: runtime.orchestrator,
    logger: runtime.logger,
  });
}

function attachEventBridge(runtime, getWindowsFn) {
  const broadcast = (channel, payload) => {
    const windows = typeof getWindowsFn === 'function' ? getWindowsFn() : [];
    for (const win of windows) {
      if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
        win.webContents.send(channel, payload);
      }
    }
  };

  const onTaskUpdated = (task) => broadcast('events:task-updated', task);
  const onEngineMetrics = (metrics) => broadcast('events:engine-metrics', metrics);
  const onLogEntry = (entry) => broadcast('events:log-entry', entry);
  const onNotification = (notification) => broadcast('events:notification', notification);

  runtime.orchestrator.on('task:updated', onTaskUpdated);
  runtime.orchestrator.on('engine:metrics', onEngineMetrics);
  runtime.logger.on('log', onLogEntry);
  runtime.notificationService.on('notification', onNotification);

  return () => {
    runtime.orchestrator.off('task:updated', onTaskUpdated);
    runtime.orchestrator.off('engine:metrics', onEngineMetrics);
    runtime.logger.off('log', onLogEntry);
    runtime.notificationService.off('notification', onNotification);
  };
}

module.exports = {
  registerAllControllers,
  attachEventBridge,
};