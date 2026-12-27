'use strict';

const { registerControllerMap } = require('./ipc.cjs');

function registerProxyController(ipcMain, { proxyService, logger = null }) {
  registerControllerMap(
    ipcMain,
    {
      'proxies:list': () => proxyService.list(),
      'proxies:get': (_event, id) => proxyService.getById(id),
      'proxies:create': (_event, payload) => proxyService.create(payload),
      'proxies:import-bulk': (_event, { rawText, region }) => proxyService.importBulk(rawText, { region }),
      'proxies:update': (_event, { id, patch }) => proxyService.update(id, patch),
      'proxies:delete': (_event, id) => proxyService.remove(id),
      'proxies:check-health': (_event, { id, timeoutMs }) => proxyService.checkHealth(id, { timeoutMs }),
    },
    { logger }
  );
}

module.exports = registerProxyController;