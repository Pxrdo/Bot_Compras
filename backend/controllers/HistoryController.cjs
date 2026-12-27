'use strict';

const { registerControllerMap } = require('./ipc.cjs');

function registerHistoryController(ipcMain, { historyDao, logger = null, notificationService = null }) {
  registerControllerMap(
    ipcMain,
    {
      'history:list': (_event, filter = {}) => {
        const limit = Math.max(1, Math.min(Number(filter?.limit || 300), 2000));
        const all = historyDao.findAll((entry) => {
          if (filter?.status && entry.status !== filter.status) return false;
          if (filter?.profileId && entry.profileId !== filter.profileId) return false;
          if (filter?.mode && entry.mode !== filter.mode) return false;
          return true;
        });
        return all.slice(0, limit);
      },
      'history:clear': () => historyDao.clear(),
      'logs:recent': (_event, limit = 200) => (logger ? logger.getRecent(Number(limit || 200)) : []),
      'notifications:recent': (_event, limit = 50) =>
        notificationService ? notificationService.getRecent(Number(limit || 50)) : [],
    },
    { logger }
  );
}

module.exports = registerHistoryController;