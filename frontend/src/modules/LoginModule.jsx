import { useEffect, useState } from 'react';
import api, { isElectron } from '../api';

const EyeIcon = ({ off }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {off ? (
      <>
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
        <line x1="1" y1="1" x2="23" y2="23" />
      </>
    ) : (
      <>
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
        <circle cx="12" cy="12" r="3" />
      </>
    )}
  </svg>
);

export default function LoginModule({ onLogin }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [statusInfo, setStatusInfo] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isElectron) return undefined;
    let cancelled = false;
    api.auth
      .status()
      .then((info) => {
        if (!cancelled) {
          setStatusInfo(info);
          if (info?.defaultUsername) setUsername(info.defaultUsername);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const session = await api.auth.login({ username, password });
      onLogin(session);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: '24px' }}>
      <div className="frame-card-halo" style={{ width: '100%', maxWidth: '460px' }}>
        <div style={{ textAlign: 'center', marginBottom: '32px' }}>
          <span className="frame-eyebrow">AppBot Desktop • Bóveda Local</span>
          <h1 className="frame-display" style={{ fontSize: '34px' }}>
            Acceso al Orquestador
          </h1>
        </div>

        {!isElectron && (
          <p role="alert" className="ui-banner" style={{ marginBottom: '20px' }}>
            Puente Electron IPC no disponible en navegador web. Inicia con <strong>npm run dev</strong> desde <strong>App_Bot/</strong> o abre el ejecutable de Windows.
          </p>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <label className="frame-input-container">
            <span className="frame-label-inner">Usuario</span>
            <input
              type="text"
              className="frame-input-inner"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </label>

          <label className="frame-input-container">
            <span className="frame-label-inner">Contraseña</span>
            <div className="frame-input-wrapper">
              <input
                type={showPassword ? 'text' : 'password'}
                className="frame-input-inner"
                placeholder="••••••••••••"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className="frame-icon-btn"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              >
                <EyeIcon off={showPassword} />
              </button>
            </div>
          </label>

          {error && (
            <p role="alert" className="ui-banner" style={{ margin: 0 }}>
              {error}
            </p>
          )}

          <button type="submit" className="frame-btn-pill" disabled={busy || !isElectron} style={{ width: '100%' }}>
            {busy ? 'Verificando…' : 'Entrar al Panel'}
          </button>

          {statusInfo && (
            <p className="ui-note" style={{ textAlign: 'center', fontSize: '12px' }}>
              Usuario inicial: <strong>{statusInfo.defaultUsername}</strong> (clave por defecto en primer arranque: <span className="ui-mono">AppBot2026!</span> — cámbiala en Ajustes).
            </p>
          )}
        </form>
      </div>
    </div>
  );
}