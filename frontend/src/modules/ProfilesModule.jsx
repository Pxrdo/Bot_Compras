import { useState } from 'react';
import { MX_STATES } from '../data/botData';
import StatusBadge from '../components/StatusBadge';
import '../styles/shared.css';

const EMPTY_FORM = {
  name: '',
  email: '',
  rfc: '',
  taxRegime: '616',
  cfdiUse: 'G03',
  membership: 'Fang Club',
  firstName: '',
  lastName: '',
  address1: '',
  address2: '',
  city: '',
  state: 'Puebla',
  postalCode: '',
  phone: '',
  cardId: '',
  fallbackCardId: '',
  proxyId: '',
  budgetLimitMxn: '',
  storeAccountEmail: '',
  storeAccountPassword: '',
};

export default function ProfilesModule({ profiles, cards, proxies, actions }) {
  const [subTab, setSubTab] = useState('profiles');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [proxyBulkText, setProxyBulkText] = useState('');
  const [proxyRegion, setProxyRegion] = useState('MX');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [checkingProxyId, setCheckingProxyId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const handleCreateProfile = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await actions.createProfile({
        name: form.name || `${form.firstName} ${form.lastName}`.trim(),
        email: form.email,
        rfc: form.rfc,
        taxRegime: form.taxRegime,
        cfdiUse: form.cfdiUse,
        membership: form.membership,
        shippingAddress: {
          firstName: form.firstName,
          lastName: form.lastName,
          address1: form.address1,
          address2: form.address2,
          city: form.city,
          state: form.state,
          postalCode: form.postalCode,
          country: 'MX',
          phone: form.phone,
        },
        sameAsShipping: true,
        cardId: form.cardId || null,
        fallbackCardId: form.fallbackCardId || null,
        proxyId: form.proxyId || null,
        budgetLimitMxn: form.budgetLimitMxn ? Number(form.budgetLimitMxn) : null,
        storeAccountEmail: form.storeAccountEmail || form.email,
        storeAccountPassword: form.storeAccountPassword || undefined,
      });
      setForm(EMPTY_FORM);
      setShowForm(false);
      setNotice('Perfil guardado correctamente.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAssignResource = async (profileId, patch) => {
    setError('');
    try {
      await actions.assignProfileResources(profileId, patch);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeleteProfile = async (id) => {
    setError('');
    try {
      await actions.deleteProfile(id);
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleImportProxies = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await actions.importProxies(proxyBulkText, proxyRegion);
      setProxyBulkText('');
      setNotice(`Proxies importados: ${res.created.length}. Errores: ${res.errors.length}.`);
      if (res.errors.length > 0) {
        setError(res.errors.map((x) => `Línea ${x.line}: ${x.error}`).join(' | '));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCheckProxy = async (id) => {
    setCheckingProxyId(id);
    setError('');
    try {
      await actions.checkProxyHealth(id);
    } catch (err) {
      setError(err.message);
    } finally {
      setCheckingProxyId(null);
    }
  };

  return (
    <div className="ui-root">
      <div className="ui-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <span className="frame-eyebrow">Gestión de Cuentas y Red</span>
          <h1 className="frame-display ui-title">Perfiles, RFC y Proxies</h1>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            className={subTab === 'profiles' ? 'frame-btn-pill' : 'frame-btn-ghost'}
            style={{ padding: '10px 18px' }}
            onClick={() => setSubTab('profiles')}
          >
            Perfiles ({profiles.length})
          </button>
          <button
            type="button"
            className={subTab === 'proxies' ? 'frame-btn-pill' : 'frame-btn-ghost'}
            style={{ padding: '10px 18px' }}
            onClick={() => setSubTab('proxies')}
          >
            Proxies ({proxies.length})
          </button>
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

      {subTab === 'profiles' && (
        <>
          {showForm && (
            <div className="frame-card ui-form-card">
              <h2 className="ui-form-title">Registrar Nuevo Perfil Completo</h2>
              <form onSubmit={handleCreateProfile} className="ui-form-grid">
                <label className="frame-input-container ui-span-4">
                  <span className="frame-label-inner">Alias del Perfil</span>
                  <input
                    type="text"
                    className="frame-input-inner"
                    placeholder="Cuenta 01 - Principal"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </label>

                <label className="frame-input-container ui-span-4">
                  <span className="frame-label-inner">Correo Electrónico *</span>
                  <input
                    type="email"
                    className="frame-input-inner"
                    placeholder="cuenta@correo.com"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    required
                  />
                </label>

                <label className="frame-input-container ui-span-4">
                  <span className="frame-label-inner">RFC Mexicano *</span>
                  <input
                    type="text"
                    className="frame-input-inner ui-mono"
                    placeholder="XAXX010101000"
                    maxLength={13}
                    value={form.rfc}
                    onChange={(e) => setForm({ ...form, rfc: e.target.value.toUpperCase() })}
                    required
                  />
                </label>

                <label className="frame-input-container ui-span-4">
                  <span className="frame-label-inner">Nombre(s) *</span>
                  <input
                    type="text"
                    className="frame-input-inner"
                    value={form.firstName}
                    onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                    required
                  />
                </label>

                <label className="frame-input-container ui-span-4">
                  <span className="frame-label-inner">Apellidos *</span>
                  <input
                    type="text"
                    className="frame-input-inner"
                    value={form.lastName}
                    onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                    required
                  />
                </label>

                <label className="frame-input-container ui-span-4">
                  <span className="frame-label-inner">Teléfono (10 dígitos) *</span>
                  <input
                    type="tel"
                    className="frame-input-inner"
                    placeholder="2221234567"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    required
                  />
                </label>

                <label className="frame-input-container ui-span-6">
                  <span className="frame-label-inner">Calle y Número *</span>
                  <input
                    type="text"
                    className="frame-input-inner"
                    placeholder="Av. Independencia 123"
                    value={form.address1}
                    onChange={(e) => setForm({ ...form, address1: e.target.value })}
                    required
                  />
                </label>

                <label className="frame-input-container ui-span-6">
                  <span className="frame-label-inner">Colonia / Interior</span>
                  <input
                    type="text"
                    className="frame-input-inner"
                    placeholder="Centro, Int. 4"
                    value={form.address2}
                    onChange={(e) => setForm({ ...form, address2: e.target.value })}
                  />
                </label>

                <label className="frame-input-container ui-span-4">
                  <span className="frame-label-inner">Ciudad *</span>
                  <input
                    type="text"
                    className="frame-input-inner"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    required
                  />
                </label>

                <label className="frame-input-container ui-span-4">
                  <span className="frame-label-inner">Estado *</span>
                  <select
                    className="frame-input-inner ui-select"
                    value={form.state}
                    onChange={(e) => setForm({ ...form, state: e.target.value })}
                  >
                    {MX_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="frame-input-container ui-span-4">
                  <span className="frame-label-inner">Código Postal (5 dígitos) *</span>
                  <input
                    type="text"
                    className="frame-input-inner ui-mono"
                    maxLength={5}
                    placeholder="74200"
                    value={form.postalCode}
                    onChange={(e) => setForm({ ...form, postalCode: e.target.value.replace(/\D/g, '') })}
                    required
                  />
                </label>

                <label className="frame-input-container ui-span-3">
                  <span className="frame-label-inner">Membresía</span>
                  <select
                    className="frame-input-inner ui-select"
                    value={form.membership}
                    onChange={(e) => setForm({ ...form, membership: e.target.value })}
                  >
                    <option value="Fang Club">Fang Club</option>
                    <option value="Overdrive">Overdrive</option>
                    <option value="Sin Membresía">Sin Membresía</option>
                  </select>
                </label>

                <label className="frame-input-container ui-span-3">
                  <span className="frame-label-inner">Tarjeta Principal</span>
                  <select
                    className="frame-input-inner ui-select"
                    value={form.cardId}
                    onChange={(e) => setForm({ ...form, cardId: e.target.value })}
                  >
                    <option value="">Sin asignar</option>
                    {cards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.bankCode} •••• {c.last4} ({c.alias})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="frame-input-container ui-span-3">
                  <span className="frame-label-inner">Proxy Asignado</span>
                  <select
                    className="frame-input-inner ui-select"
                    value={form.proxyId}
                    onChange={(e) => setForm({ ...form, proxyId: e.target.value })}
                  >
                    <option value="">Directo (Sin proxy)</option>
                    {proxies.map((px) => (
                      <option key={px.id} value={px.id}>
                        {px.label} ({px.region})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="frame-input-container ui-span-3">
                  <span className="frame-label-inner">Límite Cuenta (MXN)</span>
                  <input
                    type="number"
                    min="0"
                    className="frame-input-inner"
                    placeholder="Usa ajuste global"
                    value={form.budgetLimitMxn}
                    onChange={(e) => setForm({ ...form, budgetLimitMxn: e.target.value })}
                  />
                </label>

                <label className="frame-input-container ui-span-6">
                  <span className="frame-label-inner">Contraseña de Tienda (Opcional — cifrada para warmup)</span>
                  <input
                    type="password"
                    className="frame-input-inner"
                    placeholder="Solo si deseas auto-login en pre-calentamiento"
                    value={form.storeAccountPassword}
                    onChange={(e) => setForm({ ...form, storeAccountPassword: e.target.value })}
                  />
                </label>

                <div className="ui-span-6 ui-actions" style={{ alignItems: 'center' }}>
                  <button
                    type="button"
                    className="frame-btn-ghost ui-btn-cancel"
                    onClick={() => {
                      setShowForm(false);
                      setForm(EMPTY_FORM);
                    }}
                  >
                    Cancelar
                  </button>
                  <button type="submit" className="frame-btn-pill" disabled={busy}>
                    {busy ? 'Guardando…' : 'Guardar Perfil'}
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="frame-card ui-table-card">
            <div className="ui-toolbar">
              <div className="ui-toolbar-title">Base de Datos de Cuentas ({profiles.length})</div>
              <button
                type="button"
                className="frame-icon-btn ui-add-btn"
                aria-expanded={showForm}
                title={showForm ? 'Cerrar formulario' : 'Agregar Nuevo Perfil'}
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
                    <th>Cuenta</th>
                    <th>RFC / Envío</th>
                    <th>Tarjeta Asignada</th>
                    <th>Proxy</th>
                    <th className="ui-right">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {profiles.length === 0 ? (
                    <tr>
                      <td colSpan="5" className="ui-empty">
                        No hay perfiles registrados. Usa el botón + para crear tu primera cuenta.
                      </td>
                    </tr>
                  ) : (
                    profiles.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <div className="ui-strong">{p.name}</div>
                          <div className="ui-sub">{p.email}</div>
                          <span className="ui-tag" style={{ marginLeft: 0, marginTop: '4px' }}>
                            {p.membership}
                          </span>
                        </td>
                        <td>
                          <div className="ui-mono" style={{ fontSize: '12px' }}>
                            {p.rfc}
                          </div>
                          <div className="ui-sub">
                            {p.shippingAddress?.city}, {p.shippingAddress?.state} CP {p.shippingAddress?.postalCode}
                          </div>
                        </td>
                        <td>
                          <select
                            className="frame-input-inner ui-select"
                            style={{ fontSize: '13px', padding: '6px 8px', border: '1px solid var(--color-charcoal)', borderRadius: '6px' }}
                            value={p.cardId || ''}
                            onChange={(e) => handleAssignResource(p.id, { cardId: e.target.value || null })}
                          >
                            <option value="">Sin tarjeta</option>
                            {cards.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.bankCode} •••• {c.last4}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select
                            className="frame-input-inner ui-select"
                            style={{ fontSize: '13px', padding: '6px 8px', border: '1px solid var(--color-charcoal)', borderRadius: '6px' }}
                            value={p.proxyId || ''}
                            onChange={(e) => handleAssignResource(p.id, { proxyId: e.target.value || null })}
                          >
                            <option value="">Directo</option>
                            {proxies.map((px) => (
                              <option key={px.id} value={px.id}>
                                {px.host}:{px.port}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="ui-right">
                          {confirmDeleteId === p.id ? (
                            <span className="ui-confirm">
                              <button type="button" className="ui-link-btn" style={{ color: '#ef4444' }} onClick={() => handleDeleteProfile(p.id)}>
                                Sí, borrar
                              </button>
                              <button type="button" className="ui-link-btn" onClick={() => setConfirmDeleteId(null)}>
                                No
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="ui-danger-btn"
                              title="Eliminar perfil"
                              onClick={() => setConfirmDeleteId(p.id)}
                            >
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
        </>
      )}

      {subTab === 'proxies' && (
        <>
          <div className="frame-card" style={{ marginBottom: '28px' }}>
            <h2 className="ui-form-title">Importación Masiva de Proxies</h2>
            <form onSubmit={handleImportProxies} className="ui-form-grid">
              <label className="frame-input-container ui-span-8">
                <span className="frame-label-inner">Lista de Proxies (uno por línea: host:port, host:port:user:pass o http://user:pass@host:port)</span>
                <textarea
                  rows={4}
                  className="frame-input-inner ui-mono"
                  style={{ fontSize: '13px', resize: 'vertical' }}
                  placeholder="mx-res-01.example.net:8080:usuario:clave"
                  value={proxyBulkText}
                  onChange={(e) => setProxyBulkText(e.target.value)}
                  required
                />
              </label>

              <label className="frame-input-container ui-span-4">
                <span className="frame-label-inner">Región</span>
                <input
                  type="text"
                  className="frame-input-inner ui-mono"
                  value={proxyRegion}
                  onChange={(e) => setProxyRegion(e.target.value.toUpperCase())}
                />
              </label>

              <div className="ui-span-12 ui-actions">
                <button type="submit" className="frame-btn-pill" disabled={busy}>
                  {busy ? 'Importando…' : 'Importar Proxies'}
                </button>
              </div>
            </form>
          </div>

          <div className="frame-card ui-table-card">
            <div className="ui-toolbar">
              <div className="ui-toolbar-title">Pool de Proxies ({proxies.length})</div>
            </div>
            <div className="ui-table-scroll">
              <table className="frame-table">
                <thead>
                  <tr>
                    <th>Endpoint</th>
                    <th>Región</th>
                    <th>Estado</th>
                    <th>Latencia</th>
                    <th className="ui-right">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {proxies.length === 0 ? (
                    <tr>
                      <td colSpan="5" className="ui-empty">
                        No hay proxies cargados todavía.
                      </td>
                    </tr>
                  ) : (
                    proxies.map((px) => (
                      <tr key={px.id}>
                        <td className="ui-mono">
                          {px.protocol}://{px.host}:{px.port}
                          {px.hasAuth && <span className="ui-tag">Auth</span>}
                        </td>
                        <td className="ui-mono">{px.region}</td>
                        <td>
                          <StatusBadge status={px.status} />
                        </td>
                        <td className="ui-mono ui-muted">{px.latencyMs !== null ? `${px.latencyMs} ms` : '—'}</td>
                        <td className="ui-right">
                          <div style={{ display: 'inline-flex', gap: '8px' }}>
                            <button
                              type="button"
                              className="frame-btn-ghost"
                              style={{ padding: '4px 10px', fontSize: '12px' }}
                              disabled={checkingProxyId === px.id}
                              onClick={() => handleCheckProxy(px.id)}
                            >
                              {checkingProxyId === px.id ? 'Probando…' : 'Probar TCP'}
                            </button>
                            <button
                              type="button"
                              className="ui-danger-btn"
                              onClick={() => actions.deleteProxy(px.id)}
                            >
                              Eliminar
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}