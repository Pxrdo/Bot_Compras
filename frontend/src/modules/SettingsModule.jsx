import { useState } from 'react';
import api from '../api';
import '../styles/shared.css';

export default function SettingsModule({ settings, currentUser, actions }) {
  const [draft, setDraft] = useState({});
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const form = { ...settings, ...draft };
  const updateField = (key, value) => setDraft((prev) => ({ ...prev, [key]: value }));

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await actions.saveSettings({
        executionMode: form.executionMode,
        maxConcurrency: Number(form.maxConcurrency),
        maxMemoryMb: Number(form.maxMemoryMb),
        warmupLeadSeconds: Number(form.warmupLeadSeconds),
        pollIntervalMs: Number(form.pollIntervalMs),
        maxRetries: Number(form.maxRetries),
        baseBackoffMs: Number(form.baseBackoffMs),
        maxBackoffMs: Number(form.maxBackoffMs),
        globalBudgetLimitMxn: Number(form.globalBudgetLimitMxn),
        perAccountBudgetLimitMxn: Number(form.perAccountBudgetLimitMxn),
        maxUnitsPerProduct: Number(form.maxUnitsPerProduct),
        blockHeavyAssets: Boolean(form.blockHeavyAssets),
        headless: Boolean(form.headless),
        browserChannel: form.browserChannel,
        desktopNotifications: Boolean(form.desktopNotifications),
        webhookUrl: form.webhookUrl,
      });
      setDraft({});
      setNotice('Configuración guardada y aplicada al orquestador.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await actions.resetSettings();
      setDraft({});
      setNotice('Valores restaurados por defecto.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (pwdForm.newPassword !== pwdForm.confirmPassword) {
      setError('La nueva contraseña y su confirmación no coinciden.');
      return;
    }
    setBusy(true);
    try {
      await api.auth.changePassword({
        username: currentUser?.username || 'admin',
        currentPassword: pwdForm.currentPassword,
        newPassword: pwdForm.newPassword,
      });
      setPwdForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setNotice('Contraseña actualizada correctamente.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ui-root">
      <div className="ui-header">
        <span className="frame-eyebrow">Motor, Límites y Seguridad</span>
        <h1 className="frame-display ui-title">Ajustes del Orquestador</h1>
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

      <div className="frame-card" style={{ marginBottom: '28px' }}>
        <h2 className="ui-form-title">Parámetros Operativos y Límites</h2>
        <form onSubmit={handleSave} className="ui-form-grid">
          <label className="frame-input-container ui-span-4">
            <span className="frame-label-inner">Modo de Ejecución</span>
            <select
              className="frame-input-inner ui-select"
              value={form.executionMode}
              onChange={(e) => updateField('executionMode', e.target.value)}
            >
              <option value="simulation">Simulación (Pruebas sin cobro real)</option>
              <option value="live">Live (Playwright Shopify)</option>
            </select>
          </label>

          <label className="frame-input-container ui-span-4">
            <span className="frame-label-inner">Concurrencia Máxima (1–50)</span>
            <input
              type="number"
              min="1"
              max="50"
              className="frame-input-inner"
              value={form.maxConcurrency}
              onChange={(e) => updateField('maxConcurrency', e.target.value)}
            />
          </label>

          <label className="frame-input-container ui-span-4">
            <span className="frame-label-inner">Umbral de RAM (MB)</span>
            <input
              type="number"
              min="256"
              max="32768"
              className="frame-input-inner"
              value={form.maxMemoryMb}
              onChange={(e) => updateField('maxMemoryMb', e.target.value)}
            />
          </label>

          <label className="frame-input-container ui-span-4">
            <span className="frame-label-inner">Presupuesto Global (MXN)</span>
            <input
              type="number"
              min="0"
              className="frame-input-inner"
              value={form.globalBudgetLimitMxn}
              onChange={(e) => updateField('globalBudgetLimitMxn', e.target.value)}
            />
          </label>

          <label className="frame-input-container ui-span-4">
            <span className="frame-label-inner">Presupuesto por Cuenta (MXN)</span>
            <input
              type="number"
              min="0"
              className="frame-input-inner"
              value={form.perAccountBudgetLimitMxn}
              onChange={(e) => updateField('perAccountBudgetLimitMxn', e.target.value)}
            />
          </label>

          <label className="frame-input-container ui-span-4">
            <span className="frame-label-inner">Tope de Unidades por Producto/Cuenta</span>
            <input
              type="number"
              min="0"
              max="100"
              className="frame-input-inner"
              value={form.maxUnitsPerProduct}
              onChange={(e) => updateField('maxUnitsPerProduct', e.target.value)}
            />
          </label>

          <label className="frame-input-container ui-span-3">
            <span className="frame-label-inner">Pre-calentamiento (seg)</span>
            <input
              type="number"
              min="0"
              max="3600"
              className="frame-input-inner"
              value={form.warmupLeadSeconds}
              onChange={(e) => updateField('warmupLeadSeconds', e.target.value)}
            />
          </label>

          <label className="frame-input-container ui-span-3">
            <span className="frame-label-inner">Intervalo Monitoreo (ms)</span>
            <input
              type="number"
              min="100"
              max="60000"
              className="frame-input-inner"
              value={form.pollIntervalMs}
              onChange={(e) => updateField('pollIntervalMs', e.target.value)}
            />
          </label>

          <label className="frame-input-container ui-span-2">
            <span className="frame-label-inner">Reintentos</span>
            <input
              type="number"
              min="0"
              max="15"
              className="frame-input-inner"
              value={form.maxRetries}
              onChange={(e) => updateField('maxRetries', e.target.value)}
            />
          </label>

          <label className="frame-input-container ui-span-2">
            <span className="frame-label-inner">Backoff Base (ms)</span>
            <input
              type="number"
              min="50"
              max="30000"
              className="frame-input-inner"
              value={form.baseBackoffMs}
              onChange={(e) => updateField('baseBackoffMs', e.target.value)}
            />
          </label>

          <label className="frame-input-container ui-span-2">
            <span className="frame-label-inner">Backoff Máx (ms)</span>
            <input
              type="number"
              min="100"
              max="120000"
              className="frame-input-inner"
              value={form.maxBackoffMs}
              onChange={(e) => updateField('maxBackoffMs', e.target.value)}
            />
          </label>

          <label className="frame-input-container ui-span-4">
            <span className="frame-label-inner">Navegador Playwright (Live)</span>
            <select
              className="frame-input-inner ui-select"
              value={form.browserChannel}
              onChange={(e) => updateField('browserChannel', e.target.value)}
            >
              <option value="msedge">Microsoft Edge (Incluido en Windows)</option>
              <option value="chrome">Google Chrome</option>
              <option value="chromium">Chromium</option>
            </select>
          </label>

          <label className="frame-input-container ui-span-8">
            <span className="frame-label-inner">Webhook de Notificaciones (Discord / HTTP POST opcional)</span>
            <input
              type="url"
              className="frame-input-inner"
              placeholder="https://discord.com/api/webhooks/..."
              value={form.webhookUrl || ''}
              onChange={(e) => updateField('webhookUrl', e.target.value)}
            />
          </label>

          <div className="ui-span-12" style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', padding: '6px 0' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '14px' }}>
              <input
                type="checkbox"
                checked={Boolean(form.blockHeavyAssets)}
                onChange={(e) => updateField('blockHeavyAssets', e.target.checked)}
              />
              Bloquear imágenes/medios/fuentes (menor RAM y mayor velocidad)
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '14px' }}>
              <input
                type="checkbox"
                checked={Boolean(form.headless)}
                onChange={(e) => updateField('headless', e.target.checked)}
              />
              Ejecutar navegador en modo headless
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '14px' }}>
              <input
                type="checkbox"
                checked={Boolean(form.desktopNotifications)}
                onChange={(e) => updateField('desktopNotifications', e.target.checked)}
              />
              Notificaciones nativas de Windows
            </label>
          </div>

          <div className="ui-span-12 ui-actions">
            <button type="button" className="frame-btn-ghost ui-btn-cancel" disabled={busy} onClick={handleReset}>
              Restaurar Valores
            </button>
            <button type="submit" className="frame-btn-pill" disabled={busy}>
              {busy ? 'Guardando…' : 'Guardar Configuración'}
            </button>
          </div>
        </form>
      </div>

      <div className="frame-card">
        <h2 className="ui-form-title">Cambiar Contraseña de Acceso ({currentUser?.username || 'admin'})</h2>
        <form onSubmit={handleChangePassword} className="ui-form-grid">
          <label className="frame-input-container ui-span-4">
            <span className="frame-label-inner">Contraseña Actual *</span>
            <input
              type="password"
              className="frame-input-inner"
              value={pwdForm.currentPassword}
              onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })}
              required
            />
          </label>
          <label className="frame-input-container ui-span-4">
            <span className="frame-label-inner">Nueva Contraseña (mín. 8) *</span>
            <input
              type="password"
              minLength={8}
              className="frame-input-inner"
              value={pwdForm.newPassword}
              onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })}
              required
            />
          </label>
          <label className="frame-input-container ui-span-4">
            <span className="frame-label-inner">Confirmar Nueva Contraseña *</span>
            <input
              type="password"
              minLength={8}
              className="frame-input-inner"
              value={pwdForm.confirmPassword}
              onChange={(e) => setPwdForm({ ...pwdForm, confirmPassword: e.target.value })}
              required
            />
          </label>
          <div className="ui-span-12 ui-actions">
            <button type="submit" className="frame-btn-ghost" disabled={busy}>
              Actualizar Contraseña
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}