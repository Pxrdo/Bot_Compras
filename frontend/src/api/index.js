import { ApiError } from './errors';

const bridge = typeof window !== 'undefined' ? window.api : undefined;

export const isElectron = Boolean(bridge);

async function unwrap(promise) {
  const response = await promise;
  if (!response || typeof response !== 'object') {
    throw new ApiError('Respuesta IPC inválida desde el proceso principal.', {
      code: 'INVALID_IPC_RESPONSE',
      statusCode: 500,
    });
  }
  if (!response.ok) {
    const err = response.error || {};
    throw new ApiError(err.message || 'Error en operación del backend.', {
      code: err.code || 'BACKEND_ERROR',
      statusCode: err.statusCode || 500,
      retryable: Boolean(err.retryable),
      details: err.details || null,
    });
  }
  return response.data;
}

function buildUnavailableGroup(groupName, methodNames) {
  return Object.fromEntries(
    methodNames.map((method) => [
      method,
      async () => {
        throw new ApiError(
          `El puente Electron IPC no está disponible (${groupName}.${method}). Inicia AppBot con "npm run dev" o con el ejecutable de escritorio.`,
          { code: 'ELECTRON_IPC_UNAVAILABLE', statusCode: 503 }
        );
      },
    ])
  );
}

function buildBridgeApi(source) {
  const result = {};
  for (const [group, methods] of Object.entries(source)) {
    if (group === 'events') {
      result.events = {
        onTaskUpdated: (cb) => source.events.onTaskUpdated(cb),
        onEngineMetrics: (cb) => source.events.onEngineMetrics(cb),
        onLogEntry: (cb) => source.events.onLogEntry(cb),
        onNotification: (cb) => source.events.onNotification(cb),
      };
      continue;
    }
    result[group] = Object.fromEntries(
      Object.entries(methods).map(([name, fn]) => [name, (...args) => unwrap(fn(...args))])
    );
  }
  return result;
}

const unavailableApi = {
  auth: buildUnavailableGroup('auth', ['status', 'login', 'verify', 'logout', 'changePassword']),
  profiles: buildUnavailableGroup('profiles', [
    'list',
    'get',
    'create',
    'bulkCreate',
    'update',
    'assignResources',
    'remove',
  ]),
  cards: buildUnavailableGroup('cards', [
    'list',
    'get',
    'supportedBanks',
    'create',
    'update',
    'remove',
    'rotateVault',
  ]),
  proxies: buildUnavailableGroup('proxies', [
    'list',
    'get',
    'create',
    'importBulk',
    'update',
    'remove',
    'checkHealth',
  ]),
  tasks: buildUnavailableGroup('tasks', [
    'list',
    'get',
    'create',
    'createBatch',
    'update',
    'remove',
    'start',
    'startMany',
    'startAll',
    'stop',
    'stopAll',
    'warmup',
    'engineStatus',
  ]),
  orders: buildUnavailableGroup('orders', ['list', 'summary', 'exportCsv']),
  history: buildUnavailableGroup('history', ['list', 'clear', 'recentLogs', 'recentNotifications']),
  settings: buildUnavailableGroup('settings', ['get', 'defaults', 'update', 'reset']),
  events: {
    onTaskUpdated: () => () => {},
    onEngineMetrics: () => () => {},
    onLogEntry: () => () => {},
    onNotification: () => () => {},
  },
};

const api = isElectron ? buildBridgeApi(bridge) : unavailableApi;

export { ApiError };
export default api;