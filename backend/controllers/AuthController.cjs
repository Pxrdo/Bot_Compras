'use strict';

const { registerControllerMap } = require('./ipc.cjs');

function registerAuthController(ipcMain, { authService, logger = null }) {
  registerControllerMap(
    ipcMain,
    {
      'auth:status': () => authService.getStatus(),
      'auth:login': (_event, credentials) => authService.login(credentials),
      'auth:verify': (_event, token) => authService.verifySession(token),
      'auth:logout': (_event, token) => authService.logout(token),
      'auth:change-password': (_event, payload) => authService.changePassword(payload),
    },
    { logger }
  );
}

module.exports = registerAuthController;