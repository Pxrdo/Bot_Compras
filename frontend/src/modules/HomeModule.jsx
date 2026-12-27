import { useState } from 'react';
import { ACTIVE_TASK_STATUSES, STARTABLE_TASK_STATUSES, moneyFormat } from '../data/botData';

export default function HomeModule({ tasks, profiles, cards, proxies, settings, engineMetrics, notifications, actions }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  const activeCount = tasks.filter((t) => ACTIVE_TASK_STATUSES.includes(t.status)).length;
  const startableCount = tasks.filter((t) => STARTABLE_TASK_STATUSES.includes(t.status)).length;
  const isBotActive = activeCount > 0 || (engineMetrics?.runningCount || 0) > 0 || (engineMetrics?.scheduledCount || 0) > 0;
  const canToggle = !busy && (isBotActive || startableCount > 0);

  const toggleBot = async () => {
    setBusy(true);
    setFeedback('');
    try {
      if (isBotActive) {
        await actions.stopAllTasks();
        setFeedback('Todas las tareas activas y programadas fueron detenidas.');
      } else {
        const res = await actions.startAllTasks();
        setFeedback(`Motor encendido: ${res.started?.length || 0} tarea(s) iniciadas.`);
      }
    } catch (err) {
      setFeedback(err.message);
    } finally {
      setBusy(false);
    }
  };

  const budget = engineMetrics?.budget || {
    globalSpentMxn: 0,
    globalReservedMxn: 0,
    globalLimitMxn: settings.globalBudgetLimitMxn,
  };
  const memory = engineMetrics?.memory || {
    rssMb: 0,
    maxMemoryMb: settings.maxMemoryMb,
    activeSessions: 0,
  };

  const stats = [
    { label: 'Modo Activo', value: settings.executionMode === 'live' ? 'LIVE (Playwright)' : 'SIMULACIÓN' },
    { label: 'Cuentas / Tarjetas / Proxies', value: `${profiles.length} / ${cards.length} / ${proxies.length}` },
    {
      label: 'En ejecución / Cola / Programadas',
      value: `${engineMetrics?.runningCount || 0} / ${engineMetrics?.queuedCount || 0} / ${engineMetrics?.scheduledCount || 0}`,
    },
    {
      label: 'Presupuesto Global',
      value: `${moneyFormat.format((budget.globalSpentMxn || 0) + (budget.globalReservedMxn || 0))} / ${moneyFormat.format(budget.globalLimitMxn || 0)}`,
    },
    { label: 'Memoria RAM / Sesiones', value: `${memory.rssMb} / ${memory.maxMemoryMb} MB (${memory.activeSessions} ses.)` },
  ];

  return (
    <div style={{ minHeight: 'calc(100vh - 80px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '36px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <button
          type="button"
          onClick={toggleBot}
          disabled={!canToggle}
          aria-pressed={isBotActive}
          aria-label={isBotActive ? 'Detener todas las tareas' : 'Encender motor de tareas'}
          title={canToggle ? undefined : 'Crea tareas en Monitor Lanzamientos para encender el motor'}
          className={`bot-animado ${isBotActive ? 'active' : 'idle'}`}
          style={{
            position: 'relative',
            width: '100px',
            height: '100px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: '28px',
            background: 'none',
            border: 'none',
            cursor: canToggle ? 'pointer' : 'not-allowed',
            outline: 'none',
          }}
        >
          {isBotActive && (
            <>
              <div className="bot-ring" style={{ width: '100%', height: '100%', animationDelay: '0s' }}></div>
              <div className="bot-ring" style={{ width: '100%', height: '100%', animationDelay: '1.5s' }}></div>
            </>
          )}
          <svg
            width="48"
            height="48"
            viewBox="0 0 24 24"
            fill="none"
            stroke={isBotActive ? 'var(--color-iris-glow)' : 'var(--color-smoke)'}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{
              zIndex: 10,
              fill: isBotActive ? 'rgba(97, 153, 246, 0.1)' : 'transparent',
              transition: 'all 0.3s ease',
            }}
            aria-hidden="true"
          >
            <polygon points="12 2 2 7 12 12 22 7 12 2" />
            <polyline points="2 17 12 22 22 17" />
            <polyline points="2 12 12 17 22 12" />
            <circle cx="12" cy="12" r="2" fill={isBotActive ? 'var(--color-iris-glow)' : 'var(--color-smoke)'} />
          </svg>
        </button>

        <div style={{ textAlign: 'center' }}>
          <h1
            className="frame-display"
            style={{
              fontSize: '32px',
              marginBottom: '8px',
              color: isBotActive ? 'var(--color-carbon-vellum)' : 'var(--color-ash)',
              transition: 'color 0.3s',
            }}
          >
            BOT {isBotActive ? 'Encendido' : 'Apagado'}
          </h1>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '6px 14px',
              backgroundColor: 'var(--color-void)',
              border: '1px solid var(--color-charcoal)',
              borderRadius: '100px',
            }}
          >
            <span
              style={{
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                backgroundColor: isBotActive ? '#4ade80' : 'var(--color-smoke)',
                boxShadow: isBotActive ? '0 0 8px #16a34a' : 'none',
                transition: 'all 0.3s',
              }}
            ></span>
            <span style={{ fontSize: '12px', fontFamily: 'var(--font-eyebrow)', color: 'var(--color-smoke)' }}>
              {isBotActive ? 'EN LÍNEA' : 'EN ESPERA'} • {settings.executionMode.toUpperCase()}
            </span>
          </div>
          {feedback && (
            <p className="ui-note" style={{ marginTop: '12px' }}>
              {feedback}
            </p>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '16px', width: '100%' }}>
        {stats.map((item) => (
          <div key={item.label} className="frame-card" style={{ padding: '18px 20px' }}>
            <div style={{ fontSize: '12px', color: 'var(--color-smoke)', marginBottom: '6px' }}>{item.label}</div>
            <div className="ui-mono" style={{ fontSize: '15px', fontWeight: 600, color: 'var(--color-carbon-vellum)' }}>
              {item.value}
            </div>
          </div>
        ))}
      </div>

      {notifications.length > 0 && (
        <div className="frame-card" style={{ width: '100%', padding: '18px 22px' }}>
          <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '12px', color: 'var(--color-carbon-vellum)' }}>
            Últimas Notificaciones del Motor
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {notifications.slice(0, 4).map((n) => (
              <div
                key={n.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: '12px',
                  fontSize: '13px',
                  padding: '8px 12px',
                  borderRadius: '8px',
                  background: 'var(--color-void)',
                  border: '1px solid var(--color-charcoal)',
                }}
              >
                <span>
                  <strong style={{ color: n.severity === 'error' ? '#ef4444' : n.severity === 'success' ? '#4ade80' : 'var(--color-iris-glow)' }}>
                    {n.title}:
                  </strong>{' '}
                  {n.message}
                </span>
                <span className="ui-mono ui-muted" style={{ fontSize: '11px', whiteSpace: 'nowrap' }}>
                  {new Date(n.ts).toLocaleTimeString('es-MX')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}