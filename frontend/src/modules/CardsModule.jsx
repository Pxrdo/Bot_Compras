import { useState } from 'react';
import { CVV_MODES, SUPPORTED_BANKS } from '../data/botData';
import '../styles/shared.css';

const EMPTY_CARD = {
  alias: '',
  bankCode: 'BBVA',
  holderName: '',
  pan: '',
  expMonth: '12',
  expYear: '2029',
  cvv: '',
  cvvMode: 'tokenized',
  gatewayToken: '',
  fallbackCardId: '',
};

export default function CardsModule({ cards, actions }) {
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_CARD);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await actions.createCard({
        alias: form.alias,
        bankCode: form.bankCode,
        holderName: form.holderName,
        pan: form.pan,
        expMonth: form.expMonth,
        expYear: form.expYear,
        cvv: form.cvv,
        cvvMode: form.cvvMode,
        gatewayToken: form.gatewayToken || undefined,
        fallbackCardId: form.fallbackCardId || null,
      });
      setForm(EMPTY_CARD);
      setShowForm(false);
      setNotice('Tarjeta cifrada (AES-256-GCM) y guardada en la bóveda.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRotateVault = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await actions.rotateVault();
      setNotice(`Llave maestra rotada exitosamente (${res.rotatedCount} tarjetas re-cifradas).`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleFallbackChange = async (cardId, fallbackCardId) => {
    setError('');
    try {
      await actions.updateCard(cardId, { fallbackCardId: fallbackCardId || null });
    } catch (err) {
      setError(err.message);
    }
  };

  const handleToggleEnabled = async (card) => {
    setError('');
    try {
      await actions.updateCard(card.id, { enabled: !card.enabled });
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="ui-root">
      <div className="ui-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <span className="frame-eyebrow">Bóveda Criptográfica AES-256-GCM</span>
          <h1 className="frame-display ui-title">Tarjetas y Respaldos Bancarios</h1>
        </div>

        <button type="button" className="frame-btn-ghost" disabled={busy || cards.length === 0} onClick={handleRotateVault}>
          Rotar Llave Maestra
        </button>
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
          <h2 className="ui-form-title">Agregar Tarjeta a la Bóveda</h2>
          <form onSubmit={handleSubmit} className="ui-form-grid">
            <label className="frame-input-container ui-span-4">
              <span className="frame-label-inner">Banco Emisor *</span>
              <select
                className="frame-input-inner ui-select"
                value={form.bankCode}
                onChange={(e) => setForm({ ...form, bankCode: e.target.value })}
              >
                {SUPPORTED_BANKS.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="frame-input-container ui-span-4">
              <span className="frame-label-inner">Alias</span>
              <input
                type="text"
                className="frame-input-inner"
                placeholder="Ej. BBVA Digital 01"
                value={form.alias}
                onChange={(e) => setForm({ ...form, alias: e.target.value })}
              />
            </label>

            <label className="frame-input-container ui-span-4">
              <span className="frame-label-inner">Titular *</span>
              <input
                type="text"
                className="frame-input-inner"
                placeholder="Nombre tal como aparece en la tarjeta"
                value={form.holderName}
                onChange={(e) => setForm({ ...form, holderName: e.target.value })}
                required
              />
            </label>

            <label className="frame-input-container ui-span-6">
              <span className="frame-label-inner">Número de Tarjeta (Validación Luhn) *</span>
              <input
                type="text"
                inputMode="numeric"
                className="frame-input-inner ui-mono"
                placeholder="4111 1111 1111 1111"
                value={form.pan}
                onChange={(e) => setForm({ ...form, pan: e.target.value.replace(/[^\d\s]/g, '') })}
                required={!form.gatewayToken}
              />
            </label>

            <label className="frame-input-container ui-span-2">
              <span className="frame-label-inner">Mes (MM) *</span>
              <input
                type="text"
                maxLength={2}
                className="frame-input-inner ui-mono"
                value={form.expMonth}
                onChange={(e) => setForm({ ...form, expMonth: e.target.value.replace(/\D/g, '') })}
                required
              />
            </label>

            <label className="frame-input-container ui-span-2">
              <span className="frame-label-inner">Año (AAAA) *</span>
              <input
                type="text"
                maxLength={4}
                className="frame-input-inner ui-mono"
                value={form.expYear}
                onChange={(e) => setForm({ ...form, expYear: e.target.value.replace(/\D/g, '') })}
                required
              />
            </label>

            <label className="frame-input-container ui-span-2">
              <span className="frame-label-inner">CVV *</span>
              <input
                type="password"
                maxLength={4}
                className="frame-input-inner ui-mono"
                value={form.cvv}
                onChange={(e) => setForm({ ...form, cvv: e.target.value.replace(/\D/g, '') })}
                required={!form.gatewayToken}
              />
            </label>

            <label className="frame-input-container ui-span-4">
              <span className="frame-label-inner">Modo CVV / Tokenización</span>
              <select
                className="frame-input-inner ui-select"
                value={form.cvvMode}
                onChange={(e) => setForm({ ...form, cvvMode: e.target.value })}
              >
                {CVV_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="frame-input-container ui-span-4">
              <span className="frame-label-inner">Token de Pasarela (Opcional)</span>
              <input
                type="password"
                className="frame-input-inner ui-mono"
                placeholder="tok_..."
                value={form.gatewayToken}
                onChange={(e) => setForm({ ...form, gatewayToken: e.target.value })}
              />
            </label>

            <label className="frame-input-container ui-span-4">
              <span className="frame-label-inner">Tarjeta de Respaldo</span>
              <select
                className="frame-input-inner ui-select"
                value={form.fallbackCardId}
                onChange={(e) => setForm({ ...form, fallbackCardId: e.target.value })}
              >
                <option value="">Sin respaldo</option>
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.bankCode} •••• {c.last4} ({c.alias})
                  </option>
                ))}
              </select>
            </label>

            <div className="ui-span-12 ui-actions">
              <button
                type="button"
                className="frame-btn-ghost ui-btn-cancel"
                onClick={() => {
                  setShowForm(false);
                  setForm(EMPTY_CARD);
                }}
              >
                Cancelar
              </button>
              <button type="submit" className="frame-btn-pill" disabled={busy}>
                {busy ? 'Cifrando…' : 'Guardar en Bóveda'}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="frame-card ui-table-card">
        <div className="ui-toolbar">
          <div className="ui-toolbar-title">Tarjetas Almacenadas ({cards.length})</div>
          <button
            type="button"
            className="frame-icon-btn ui-add-btn"
            aria-expanded={showForm}
            title={showForm ? 'Cancelar' : 'Agregar Nueva Tarjeta'}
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
                <th>Banco / Alias</th>
                <th>Número</th>
                <th>Modo CVV</th>
                <th>Respaldo</th>
                <th>Estado</th>
                <th className="ui-right">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {cards.length === 0 ? (
                <tr>
                  <td colSpan="6" className="ui-empty">
                    No hay tarjetas en la bóveda. Los datos se cifran localmente y nunca se escriben en texto plano.
                  </td>
                </tr>
              ) : (
                cards.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <div className="ui-strong">
                        {c.bankCode} — {c.alias}
                      </div>
                      <div className="ui-sub">
                        {c.holderName} • Exp {c.expMonth}/{c.expYear}
                      </div>
                    </td>
                    <td className="ui-mono">
                      {c.maskedNumber} <span className="ui-tag">{c.brand}</span>
                    </td>
                    <td>
                      <span className="ui-tag" style={{ marginLeft: 0 }}>
                        {c.cvvMode}
                      </span>
                    </td>
                    <td>
                      <select
                        className="frame-input-inner ui-select"
                        style={{ fontSize: '13px', padding: '6px 8px', border: '1px solid var(--color-charcoal)', borderRadius: '6px' }}
                        value={c.fallbackCardId || ''}
                        onChange={(e) => handleFallbackChange(c.id, e.target.value)}
                      >
                        <option value="">Ninguna</option>
                        {cards
                          .filter((other) => other.id !== c.id)
                          .map((other) => (
                            <option key={other.id} value={other.id}>
                              {other.bankCode} •••• {other.last4}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="frame-btn-ghost"
                        style={{ padding: '4px 10px', fontSize: '12px' }}
                        onClick={() => handleToggleEnabled(c)}
                      >
                        {c.enabled ? 'Activa' : 'Pausada'}
                      </button>
                    </td>
                    <td className="ui-right">
                      {confirmDeleteId === c.id ? (
                        <span className="ui-confirm">
                          <button
                            type="button"
                            className="ui-link-btn"
                            style={{ color: '#ef4444' }}
                            onClick={async () => {
                              await actions.deleteCard(c.id);
                              setConfirmDeleteId(null);
                            }}
                          >
                            Confirmar
                          </button>
                          <button type="button" className="ui-link-btn" onClick={() => setConfirmDeleteId(null)}>
                            Cancelar
                          </button>
                        </span>
                      ) : (
                        <button type="button" className="ui-danger-btn" onClick={() => setConfirmDeleteId(c.id)}>
                          Eliminar
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}