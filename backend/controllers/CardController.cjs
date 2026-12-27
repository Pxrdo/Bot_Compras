'use strict';

const { registerControllerMap } = require('./ipc.cjs');

function registerCardController(ipcMain, { cardService, logger = null }) {
  registerControllerMap(
    ipcMain,
    {
      'cards:list': () => cardService.list(),
      'cards:get': (_event, id) => cardService.getById(id),
      'cards:supported-banks': () => cardService.listSupportedBanks(),
      'cards:create': (_event, payload) => cardService.create(payload),
      'cards:update': (_event, { id, patch }) => cardService.update(id, patch),
      'cards:delete': (_event, id) => cardService.remove(id),
      'cards:rotate-vault': () => cardService.rotateVaultKey(),
    },
    { logger }
  );
}

module.exports = registerCardController;