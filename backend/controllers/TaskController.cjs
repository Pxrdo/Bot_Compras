'use strict';

const { registerControllerMap } = require('./ipc.cjs');

function registerTaskController(ipcMain, { orchestrator, logger = null }) {
  registerControllerMap(
    ipcMain,
    {
      'tasks:list': () => orchestrator.listTasks(),
      'tasks:get': (_event, id) => orchestrator.getTask(id),
      'tasks:create': (_event, payload) => orchestrator.createTask(payload),
      'tasks:create-batch': (_event, payload) => orchestrator.createBatchTasks(payload),
      'tasks:update': (_event, { id, patch }) => orchestrator.updateTask(id, patch),
      'tasks:delete': (_event, id) => orchestrator.deleteTask(id),
      'tasks:start': (_event, { id, ignoreSchedule = false }) => orchestrator.startTask(id, { ignoreSchedule }),
      'tasks:start-many': (_event, { taskIds, ignoreSchedule = false }) =>
        orchestrator.startTasks(taskIds, { ignoreSchedule }),
      'tasks:start-all': (_event, options = {}) => orchestrator.startAllIdle(options),
      'tasks:stop': (_event, id) => orchestrator.stopTask(id),
      'tasks:stop-all': () => orchestrator.stopAll(),
      'tasks:warmup': (_event, taskIds) => orchestrator.warmupTasks(taskIds),
      'engine:status': () => orchestrator.getEngineStatus(),
    },
    { logger }
  );
}

module.exports = registerTaskController;