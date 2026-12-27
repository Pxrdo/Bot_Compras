import { useState } from 'react';
import { ACTIVE_TASK_STATUSES, SHIPPING_METHODS, moneyFormat } from '../data/botData';
import StatusBadge from '../components/StatusBadge';
import '../styles/shared.css';

const EMPTY_TASK = {
  productName: '',
  productUrl: '',
  variantId: '',
  quantity: 1,
  unitPriceMxn: 1299,
  shippingMethod: 'standard',
  mode: '',
  scheduledAt: '',
  maxAvailabilityPolls: 30,
};

export default function TasksModule({ tasks, profiles, settings, engineMetrics, actions }) {
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_TASK);
  const [selectedProfileIds, setSelectedProfileIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const toggleProfileSelection = (id) => {
    setSelectedProfileIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectAllProfiles = () => {
    if (selectedProfileIds.length === profiles.length) {
      setSelectedProfileIds([]);
    } else {
      setSelectedProfileIds(profiles.map((p) => p.id));
    }
  };

  const handleCreateBatch = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (selectedProfileIds.length === 0) {
      setError('Selecciona al menos un perfil para crear tareas.');
      return;
    }

    setBusy(true);
    try {
      const scheduledIso = form.scheduledAt ? new Date(form.scheduledAt).toISOString() : null;
      const res = await actions.createBatchTasks({
        profileIds: selectedProfileIds,
        productName: form.productName || 'Lanzamiento Objetivo',
        productUrl: form.productUrl,
        variantId: form.variantId || null,
        quantity: Number(form.quantity || 1),
        unitPriceMxn: form.unitPriceMxn ? Number(form.unitPriceMxn) : null,
        shippingMethod: form.shippingMethod,
        mode: form.mode || null,
        scheduledAt: scheduledIso,
        maxAvailabilityPolls: Number(form.maxAvailabilityPolls || 30),
      });

      setNotice(`Tareas creadas: ${res.created.length}. Errores: ${res.errors.length}.`);
      if (res.errors.length > 0) {
        setError(res.errors.map((x) => x.error).join(' | '));
      }
      if (res.created.length > 0) {
        setForm(EMPTY_TASK);
        setSelectedProfileIds([]);
        setShowForm(false);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleWarmupAll = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const ids = tasks.map((t) => t.id);
      const res = await actions.warmupTasks(ids);
      const totalWarmed = res.reduce((acc, item) => acc + (item.warmed?.length || 0), 0);
      setNotice(`Sesiones pre-calentadas: ${totalWarmed}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const memory = engineMetrics?.memory || { rssMb: 0, maxMemoryMb: settings.maxMemoryMb, activeSessions: 0 };
  const budget = engineMetrics?.budget || { globalSpentMxn: 0, globalReservedMxn: 0, globalLimitMxn: settings.globalBudgetLimitMxn };

  return (
    <div className="ui-root">
      <div className="ui-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <span className="frame-eyebrow">Motor Concurrente • {settings.executionMode.toUpperCase()}</span>
          <h1 className="frame-display ui-title">Monitor de Lanzamientos</h1>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="frame-btn-ghost" disabled={busy || tasks.length === 0} onClick={handleWarmupAll}>
            Pre-calentar
          </button>
          <button
            type="button"
            className="frame-btn-pill"
            disabled={busy || tasks.length === 0}
            onClick={() => actions.startAllTasks().catch((err) => setError(err.message))}
          >
            Iniciar Todas
          </button>
          <button
            type="button"
            className="frame-btn-ghost"
            style={{ borderColor: '#ef4444', color: '#ef4444' }}
            disabled={busy}
            onClick={() => actions.stopAllTasks().catch((err) => setError(err.message))}
          >
            Detener Todas
          </button>
        </div>
      </div>

      {/* Barra de Telemetría */}
      <div className="frame-card" style={{ marginBottom: '24px', padding: '16px 20px', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
        <div className="ui-mono" style={{ fontSize: '12px' }}>
          CONCURRENCIA: <strong>{engineMetrics?.runningCount || 0} / {settings.maxConcurrency}</strong> • EN COLA:{' '}
          <strong>{engineMetrics?.queuedCount || 0}</strong> • PROGRAMADAS: <strong>{engineMetrics?.scheduledCount || 0}</strong>
        </div>
        <div className="ui-mono" style={{ fontSize: '12px' }}>
          RAM: <strong>{memory.rssMb} / {memory.maxMemoryMb} MB</strong> • SESIONES: <strong>{memory.activeSessions}</strong>
        </div>
        <div className="ui-mono" style={{ fontSize: '12px' }}>
          GASTO: <strong>{moneyFormat.format((budget.globalSpentMxn || 0) + (budget.globalReservedMxn || 0))}</strong> /{' '}
          {moneyFormat.format(budget.globalLimitMxn || 0)}
        </div>
      </div>

      {error && (
        <p role="alert" className="ui-banner">
          {error}
        </p>
      )}
      {notice && (
        <p className="ui-ok" style={{ marginBottom: '16px' }}>
          {notice}
        </p>
      )}

      {showForm && (
        <div className="frame-card ui-form-card">
          <h2 className="ui-form-title">Crear Tarea Individual o en Lote</h2>
          <form onSubmit={handleCreateBatch} className="ui-form-grid">
            <label className="frame-input-container ui-span-4">
              <span className="frame-label-inner">Nombre del Producto *</span>
              <input
                type="text"
                className="frame-input-inner"
                placeholder="Monster High Draculaura Collector"
                value={form.productName}
                onChange={(e) => setForm({ ...form, productName: e.target.value })}
                required
              />
            </label>

            <label className="frame-input-container ui-span-8">
              <span className="frame-label-inner">URL del Producto (Shopify / Comercio) *</span>
              <input
                type="url"
                className="frame-input-inner"
                placeholder="https://creations.mattel.com/products/..."
                value={form.productUrl}
                onChange={(e) => setForm({ ...form, productUrl: e.target.value })}
                required
              />
            </label>

            <label className="frame-input-container ui-span-3">
              <span className="frame-label-inner">Variant ID (Opcional)</span>
              <input
                type="text"
                className="frame-input-inner ui-mono"
                placeholder="Automático"
                value={form.variantId}
                onChange={(e) => setForm({ ...form, variantId: e.target.value })}
              />
            </label>

            <label className="frame-input-container ui-span-2">
              <span className="frame-label-inner">Cantidad *</span>
              <input
                type="number"
                min="1"
                max="10"
                className="frame-input-inner"
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                required
              />
            </label>

            <label className="frame-input-container ui-span-3">
              <span className="frame-label-inner">Precio Estimado (MXN)</span>
              <input
                type="number"
                min="1"
                className="frame-input-inner"
                value={form.unitPriceMxn}
                onChange={(e) => setForm({ ...form, unitPriceMxn: e.target.value })}
              />
            </label>

            <label className="frame-input-container ui-span-2">
              <span className="frame-label-inner">Envío</span>
              <select
                className="frame-input-inner ui-select"
                value={form.shippingMethod}
                onChange={(e) => setForm({ ...form, shippingMethod: e.target.value })}
              >
                {SHIPPING_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="frame-input-container ui-span-2">
              <span className="frame-label-inner">Modo</span>
              <select
                className="frame-input-inner ui-select"
                value={form.mode}
                onChange={(e) => setForm({ ...form, mode: e.target.value })}
              >
                <option value="">Global ({settings.executionMode})</option>
                <option value="simulation">Simulación</option>
                <option value="live">Live (Playwright)</option>
              </select>
            </label>

            <label className="frame-input-container ui-span-6">
              <span className="frame-label-inner">Programar Lanzamiento (Scheduler — Opcional)</span>
              <input
                type="datetime-local"
                className="frame-input-inner"
                value={form.scheduledAt}
                onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })}
              />
            </label>

            <label className="frame-input-container ui-span-6">
              <span className="frame-label-inner">Intentos Máximos de Monitoreo de Stock</span>
              <input
                type="number"
                min="1"
                max="500"
                className="frame-input-inner"
                value={form.maxAvailabilityPolls}
                onChange={(e) => setForm({ ...form, maxAvailabilityPolls: e.target.value })}
              />
            </label>

            <div className="ui-span-12">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span className="frame-label-inner" style={{ margin: 0 }}>
                  Cuentas Seleccionadas ({selectedProfileIds.length} / {profiles.length})
                </span>
                <button type="button" className="ui-link-btn" onClick={selectAllProfiles}>
                  {selectedProfileIds.length === profiles.length ? 'Deseleccionar todas' : 'Seleccionar todas'}
                </button>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                  gap: '8px',
                  maxHeight: '160px',
                  overflowY: 'auto',
                  padding: '10px',
                  borderRadius: '8px',
                  background: 'var(--color-void)',
                  border: '1px solid var(--color-charcoal)',
                }}
              >
                {profiles.length === 0 ? (
                  <span className="ui-note">Primero registra perfiles con tarjeta asignada en Perfiles y RFC.</span>
                ) : (
                  profiles.map((p) => (
                    <label
                      key={p.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        fontSize: '13px',
                        cursor: 'pointer',
                        color: p.cardId ? 'var(--color-carbon-vellum)' : 'var(--color-smoke)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={selectedProfileIds.includes(p.id)}
                        onChange={() => toggleProfileSelection(p.id)}
                      />
                      <span>
                        {p.name} ({p.email}){!p.cardId ? ' [sin tarjeta]' : ''}
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>

            <div className="ui-span-12 ui-actions">
              <button type="button" className="frame-btn-ghost ui-btn-cancel" onClick={() => setShowForm(false)}>
                Cancelar
              </button>
              <button type="submit" className="frame-btn-pill" disabled={busy}>
                {busy ? 'Creando…' : `Crear ${selectedProfileIds.length || ''} Tarea(s)`}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="frame-card ui-table-card">
        <div className="ui-toolbar">
          <div className="ui-toolbar-title">Cola de Tareas ({tasks.length})</div>
          <button
            type="button"
            className="frame-icon-btn ui-add-btn"
            aria-expanded={showForm}
            title={showForm ? 'Cerrar' : 'Crear Nueva Tarea'}
            onClick={() => setShowForm((v) => !v)}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        </div>

        <div className="ui-table-scroll">
          <table className="frame-table">
            <thead>
              <tr>
                <th>Producto / Modo</th>
                <th>Cuenta</th>
                <th>Cant.</th>
                <th>Estado</th>
                <th>Detalle / Orden</th>
                <th className="ui-right">Control</th>
              </tr>
            </thead>
            <tbody>
              {tasks.length === 0 ? (
                <tr>
                  <td colSpan="6" className="ui-empty">
                    No hay tareas creadas. Haz clic en + para crear tareas individuales o en lote.
                  </td>
                </tr>
              ) : (
                tasks.map((t) => {
                  const isActive = ACTIVE_TASK_STATUSES.includes(t.status);
                  return (
                    <tr key={t.id}>
                      <td>
                        <div className="ui-strong">{t.productName}</div>
                        <div className="ui-sub ui-mono">
                          {(t.mode || settings.executionMode).toUpperCase()}
                          {t.scheduledAt ? ` • Prog: ${new Date(t.scheduledAt).toLocaleString('es-MX')}` : ''}
                        </div>
                      </td>
                      <td style={{ fontSize: '13px' }}>{t.profileEmail}</td>
                      <td className="ui-mono">{t.quantity}</td>
                      <td>
                        <StatusBadge status={t.status} />
                      </td>
                      <td>
                        <div style={{ fontSize: '13px' }}>{t.statusMessage}</div>
                        {t.orderId && (
                          <div className="ui-mono" style={{ fontSize: '12px', color: '#4ade80' }}>
                            Orden: {t.orderId}
                          </div>
                        )}
                        {t.lastError && (
                          <div style={{ fontSize: '12px', color: '#ef4444' }}>{t.lastError}</div>
                        )}
                      </td>
                      <td className="ui-right">
                        <div style={{ display: 'inline-flex', gap: '8px' }}>
                          {isActive ? (
                            <button
                              type="button"
                              className="frame-btn-ghost"
                              style={{ padding: '4px 10px', fontSize: '12px', borderColor: '#ef4444', color: '#ef4444' }}
                              onClick={() => actions.stopTask(t.id).catch((err) => setError(err.message))}
                            >
                              Detener
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="frame-btn-ghost"
                              style={{ padding: '4px 10px', fontSize: '12px' }}
                              onClick={() => actions.startTask(t.id).catch((err) => setError(err.message))}
                            >
                              Iniciar
                            </button>
                          )}
                          {!isActive && (
                            <button
                              type="button"
                              className="ui-danger-btn"
                              onClick={() => actions.deleteTask(t.id).catch((err) => setError(err.message))}
                            >
                              Borrar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}