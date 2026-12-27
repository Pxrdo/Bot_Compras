'use strict';

const path = require('path');
const fs = require('fs');
const { StructuredLogger } = require('./services/StructuredLogger.cjs');
const { CardVault } = require('./services/CardVault.cjs');
const AuthService = require('./services/AuthService.cjs');
const CardService = require('./services/CardService.cjs');
const { ProxyService } = require('./services/ProxyService.cjs');
const ProfileService = require('./services/ProfileService.cjs');
const NotificationService = require('./services/NotificationService.cjs');

const ProfileDao = require('./dao/ProfileDao.cjs');
const CardDao = require('./dao/CardDao.cjs');
const ProxyDao = require('./dao/ProxyDao.cjs');
const TaskDao = require('./dao/TaskDao.cjs');
const OrderDao = require('./dao/OrderDao.cjs');
const HistoryDao = require('./dao/HistoryDao.cjs');
const { SettingsDao } = require('./dao/SettingsDao.cjs');

const { BankAdapterRegistry, PaymentExecutionCoordinator } = require('./adapters/payment/BankAdapters.cjs');
const ShopifyPlaywrightAdapter = require('./adapters/commerce/ShopifyPlaywrightAdapter.cjs');
const SimulationCommerceAdapter = require('./adapters/commerce/SimulationCommerceAdapter.cjs');

const IdempotencyLockManager = require('./orchestration/IdempotencyLockManager.cjs');
const { BudgetGuard } = require('./orchestration/BudgetGuard.cjs');
const { RetryPolicy } = require('./orchestration/RetryPolicy.cjs');
const SessionWarmupManager = require('./orchestration/SessionWarmupManager.cjs');
const DropScheduler = require('./orchestration/DropScheduler.cjs');
const { TaskOrchestrator } = require('./orchestration/TaskOrchestrator.cjs');

const { registerAllControllers, attachEventBridge } = require('./controllers/index.cjs');

function createBackendRuntime({
  baseDir,
  masterPassphrase = null,
  safeStorageProvider = null,
  simulationOptions = {},
  playwrightLoader = null,
  memoryReader = null,
  electronNotificationCtor = null,
} = {}) {
  const dataDir = path.join(baseDir, 'data');
  const vaultDir = path.join(baseDir, 'vault');
  const logDir = path.join(baseDir, 'logs');

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });

  const logger = new StructuredLogger({ logDir });
  const cardVault = new CardVault({
    storageDir: vaultDir,
    masterPassphrase,
    safeStorageProvider,
  });

  const profileDao = new ProfileDao(dataDir);
  const cardDao = new CardDao(dataDir);
  const proxyDao = new ProxyDao(dataDir);
  const taskDao = new TaskDao(dataDir);
  const orderDao = new OrderDao(dataDir);
  const historyDao = new HistoryDao(dataDir);
  const settingsDao = new SettingsDao(dataDir);

  const bankRegistry = new BankAdapterRegistry({ logger });
  const authService = new AuthService({ dataDir, logger });
  const cardService = new CardService({ cardDao, cardVault, bankRegistry, logger });
  const proxyService = new ProxyService({ proxyDao, logger });
  const profileService = new ProfileService({
    profileDao,
    cardService,
    proxyService,
    cardVault,
    logger,
  });
  const notificationService = new NotificationService({
    settingsDao,
    logger,
    electronNotificationCtor,
  });

  const paymentCoordinator = new PaymentExecutionCoordinator({
    cardService,
    bankRegistry,
    logger,
  });

  const commerceAdapters = {
    simulation: new SimulationCommerceAdapter({ logger, ...simulationOptions }),
    live: new ShopifyPlaywrightAdapter({ logger, playwrightLoader }),
  };

  const lockManager = new IdempotencyLockManager({ dataDir, orderDao, logger });
  const budgetGuard = new BudgetGuard({ orderDao, settingsDao, profileDao, logger });
  const retryPolicy = new RetryPolicy({ logger });
  const warmupManager = new SessionWarmupManager({ settingsDao, logger, memoryReader });
  const scheduler = new DropScheduler({ logger });

  const orchestrator = new TaskOrchestrator({
    taskDao,
    orderDao,
    historyDao,
    settingsDao,
    profileService,
    cardService,
    proxyService,
    notificationService,
    commerceAdapters,
    paymentCoordinator,
    lockManager,
    budgetGuard,
    retryPolicy,
    warmupManager,
    scheduler,
    logger,
  });

  return {
    dirs: { baseDir, dataDir, vaultDir, logDir },
    logger,
    cardVault,
    profileDao,
    cardDao,
    proxyDao,
    taskDao,
    orderDao,
    historyDao,
    settingsDao,
    bankRegistry,
    authService,
    cardService,
    proxyService,
    profileService,
    notificationService,
    paymentCoordinator,
    commerceAdapters,
    lockManager,
    budgetGuard,
    retryPolicy,
    warmupManager,
    scheduler,
    orchestrator,
    async shutdown() {
      await orchestrator.shutdown();
      cardVault.destroy();
    },
  };
}

function startElectronApp() {
  const { app, BrowserWindow, ipcMain } = require('electron');

  let mainWindow = null;
  let runtime = null;
  let detachBridge = null;
  let isQuitting = false;

  const createMainWindow = () => {
    const iconPath = path.join(__dirname, '../build/icon.ico');
    mainWindow = new BrowserWindow({
      width: 1360,
      height: 860,
      minWidth: 1080,
      minHeight: 700,
      backgroundColor: '#0f1117',
      icon: fs.existsSync(iconPath) ? iconPath : undefined,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    mainWindow.once('ready-to-show', () => {
      mainWindow.show();
    });

    const devUrl = process.env.ELECTRON_RENDERER_URL;
    if (process.env.NODE_ENV === 'development' && devUrl) {
      mainWindow.loadURL(devUrl);
    } else {
      const distIndex = path.join(__dirname, '../frontend/dist/index.html');
      mainWindow.loadFile(distIndex);
    }

    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  };

  app.whenReady().then(() => {
    const baseDir = path.join(app.getPath('userData'), 'AppBotRuntime');
    runtime = createBackendRuntime({ baseDir });
    registerAllControllers(ipcMain, runtime);
    detachBridge = attachEventBridge(runtime, () => BrowserWindow.getAllWindows());
    runtime.logger.info('Main', 'app_initialized', {
      baseDir,
      mode: runtime.settingsDao.get().executionMode,
    });

    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('before-quit', async (event) => {
    if (isQuitting || !runtime) return;
    event.preventDefault();
    isQuitting = true;
    try {
      detachBridge?.();
      await runtime.shutdown();
    } finally {
      app.exit(0);
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

if (require.main === module) {
  startElectronApp();
}

module.exports = {
  createBackendRuntime,
  startElectronApp,
};