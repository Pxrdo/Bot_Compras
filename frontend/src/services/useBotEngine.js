import { useCallback, useEffect, useState } from 'react';
import api, { isElectron } from '../api';
import { DEFAULT_SETTINGS_UI } from '../data/botData';

async function fetchFullSnapshot() {
  const [profiles, cards, proxies, tasks, orders, orderSummary, history, logs, notifications, settings, engineMetrics] =
    await Promise.all([
      api.profiles.list(),
      api.cards.list(),
      api.proxies.list(),
      api.tasks.list(),
      api.orders.list(),
      api.orders.summary(),
      api.history.list({ limit: 300 }),
      api.history.recentLogs(200),
      api.history.recentNotifications(50),
      api.settings.get(),
      api.tasks.engineStatus(),
    ]);
  return { profiles, cards, proxies, tasks, orders, orderSummary, history, logs, notifications, settings, engineMetrics };
}

export default function useBotEngine({ enabled }) {
  const [profiles, setProfiles] = useState([]);
  const [cards, setCards] = useState([]);
  const [proxies, setProxies] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [orders, setOrders] = useState([]);
  const [orderSummary, setOrderSummary] = useState(null);
  const [history, setHistory] = useState([]);
  const [logs, setLogs] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS_UI);
  const [engineMetrics, setEngineMetrics] = useState(null);
  const [error, setError] = useState(() =>
    isElectron ? '' : 'Entorno Electron IPC no detectado. Ejecuta la app con "npm run dev" o desde el instalador .exe.'
  );

  const applySnapshot = useCallback((snap) => {
    setProfiles(snap.profiles);
    setCards(snap.cards);
    setProxies(snap.proxies);
    setTasks(snap.tasks);
    setOrders(snap.orders);
    setOrderSummary(snap.orderSummary);
    setHistory(snap.history);
    setLogs(snap.logs);
    setNotifications(snap.notifications);
    setSettings(snap.settings);
    setEngineMetrics(snap.engineMetrics);
    setError('');
  }, []);

  const refreshTelemetry = useCallback(async () => {
    if (!isElectron) return;
    const [o, sum, h, status] = await Promise.all([
      api.orders.list(),
      api.orders.summary(),
      api.history.list({ limit: 300 }),
      api.tasks.engineStatus(),
    ]);
    setOrders(o);
    setOrderSummary(sum);
    setHistory(h);
    setEngineMetrics(status);
  }, []);

  const refreshAll = useCallback(async () => {
    if (!isElectron) return;
    try {
      const snap = await fetchFullSnapshot();
      applySnapshot(snap);
    } catch (err) {
      setError(err.message);
    }
  }, [applySnapshot]);

  useEffect(() => {
    if (!enabled || !isElectron) return undefined;

    let cancelled = false;
    fetchFullSnapshot()
      .then((snap) => {
        if (!cancelled) applySnapshot(snap);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });

    const offTask = api.events.onTaskUpdated((updatedTask) => {
      setTasks((prev) => {
        const exists = prev.some((t) => t.id === updatedTask.id);
        return exists ? prev.map((t) => (t.id === updatedTask.id ? updatedTask : t)) : [updatedTask, ...prev];
      });
      if (['completed', 'pending_payment', 'pending_3ds', 'declined', 'failed'].includes(updatedTask.status)) {
        refreshTelemetry().catch(() => {});
      }
    });

    const offMetrics = api.events.onEngineMetrics((metrics) => {
      setEngineMetrics(metrics);
    });

    const offLogs = api.events.onLogEntry((entry) => {
      setLogs((prev) => {
        const next = [...prev, entry];
        return next.length > 300 ? next.slice(-300) : next;
      });
    });

    const offNotif = api.events.onNotification((notif) => {
      setNotifications((prev) => [notif, ...prev].slice(0, 50));
    });

    return () => {
      cancelled = true;
      offTask();
      offMetrics();
      offLogs();
      offNotif();
    };
  }, [enabled, applySnapshot, refreshTelemetry]);

  const actions = {
    refreshAll,
    refreshTelemetry,

    // Perfiles
    createProfile: async (payload) => {
      const created = await api.profiles.create(payload);
      setProfiles((prev) => [...prev, created]);
      return created;
    },
    bulkCreateProfiles: async (list) => {
      const res = await api.profiles.bulkCreate(list);
      if (res.created?.length) {
        setProfiles((prev) => [...prev, ...res.created]);
      }
      return res;
    },
    updateProfile: async (id, patch) => {
      const updated = await api.profiles.update(id, patch);
      setProfiles((prev) => prev.map((p) => (p.id === id ? updated : p)));
      return updated;
    },
    assignProfileResources: async (id, resources) => {
      const updated = await api.profiles.assignResources(id, resources);
      setProfiles((prev) => prev.map((p) => (p.id === id ? updated : p)));
      return updated;
    },
    deleteProfile: async (id) => {
      await api.profiles.remove(id);
      setProfiles((prev) => prev.filter((p) => p.id !== id));
    },

    // Tarjetas
    createCard: async (payload) => {
      const created = await api.cards.create(payload);
      setCards((prev) => [...prev, created]);
      return created;
    },
    updateCard: async (id, patch) => {
      const updated = await api.cards.update(id, patch);
      setCards((prev) => prev.map((c) => (c.id === id ? updated : c)));
      return updated;
    },
    deleteCard: async (id) => {
      await api.cards.remove(id);
      setCards((prev) => prev.filter((c) => c.id !== id));
      setProfiles((prev) =>
        prev.map((p) => ({
          ...p,
          cardId: p.cardId === id ? null : p.cardId,
          fallbackCardId: p.fallbackCardId === id ? null : p.fallbackCardId,
        }))
      );
    },
    rotateVault: async () => api.cards.rotateVault(),

    // Proxies
    createProxy: async (payload) => {
      const created = await api.proxies.create(payload);
      setProxies((prev) => [...prev, created]);
      return created;
    },
    importProxies: async (rawText, region) => {
      const res = await api.proxies.importBulk(rawText, region);
      if (res.created?.length) {
        setProxies((prev) => [...prev, ...res.created]);
      }
      return res;
    },
    checkProxyHealth: async (id) => {
      const updated = await api.proxies.checkHealth(id);
      setProxies((prev) => prev.map((p) => (p.id === id ? updated : p)));
      return updated;
    },
    deleteProxy: async (id) => {
      await api.proxies.remove(id);
      setProxies((prev) => prev.filter((p) => p.id !== id));
    },

    // Tareas y Orquestador
    createTask: async (payload) => {
      const created = await api.tasks.create(payload);
      setTasks((prev) => (prev.some((t) => t.id === created.id) ? prev : [created, ...prev]));
      return created;
    },
    createBatchTasks: async (payload) => {
      const res = await api.tasks.createBatch(payload);
      if (res.created?.length) {
        setTasks((prev) => {
          const existingIds = new Set(prev.map((t) => t.id));
          const fresh = res.created.filter((t) => !existingIds.has(t.id));
          return [...fresh, ...prev];
        });
      }
      return res;
    },
    deleteTask: async (id) => {
      await api.tasks.remove(id);
      setTasks((prev) => prev.filter((t) => t.id !== id));
    },
    startTask: async (id, ignoreSchedule = false) => api.tasks.start(id, ignoreSchedule),
    startAllTasks: async (options = {}) => api.tasks.startAll(options),
    stopTask: async (id) => api.tasks.stop(id),
    stopAllTasks: async () => {
      const status = await api.tasks.stopAll();
      setEngineMetrics(status);
      return status;
    },
    warmupTasks: async (taskIds) => api.tasks.warmup(taskIds),

    // Historial y Órdenes
    clearHistory: async () => {
      await api.history.clear();
      setHistory([]);
    },
    exportOrdersCsv: async () => api.orders.exportCsv(),

    // Configuración
    saveSettings: async (patch) => {
      const updated = await api.settings.update(patch);
      setSettings(updated);
      const status = await api.tasks.engineStatus();
      setEngineMetrics(status);
      return updated;
    },
    resetSettings: async () => {
      const reset = await api.settings.reset();
      setSettings(reset);
      const status = await api.tasks.engineStatus();
      setEngineMetrics(status);
      return reset;
    },
  };

  return {
    profiles,
    cards,
    proxies,
    tasks,
    orders,
    orderSummary,
    history,
    logs,
    notifications,
    settings,
    engineMetrics,
    error,
    actions,
  };
}