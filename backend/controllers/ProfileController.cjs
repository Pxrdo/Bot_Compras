'use strict';

const { registerControllerMap } = require('./ipc.cjs');

function registerProfileController(ipcMain, { profileService, logger = null }) {
  registerControllerMap(
    ipcMain,
    {
      'profiles:list': () => profileService.list(),
      'profiles:get': (_event, id) => profileService.getById(id),
      'profiles:create': (_event, payload) => profileService.create(payload),
      'profiles:bulk-create': (_event, list) => profileService.bulkCreate(list),
      'profiles:update': (_event, { id, patch }) => profileService.update(id, patch),
      'profiles:assign-resources': (_event, { id, cardId, fallbackCardId, proxyId }) =>
        profileService.assignResources(id, { cardId, fallbackCardId, proxyId }),
      'profiles:delete': (_event, id) => profileService.remove(id),
    },
    { logger }
  );
}

module.exports = registerProfileController;