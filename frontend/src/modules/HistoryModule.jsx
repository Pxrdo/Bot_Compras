import { useState } from 'react';
import { moneyFormat } from '../data/botData';
import StatusBadge from '../components/StatusBadge';
import '../styles/shared.css';

export default function HistoryModule({ orders, orderSummary, history, logs, actions }) {
  const [view, setView] = useState('orders');
  const [statusFilter, setStatusFilter] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleExportCsv = async () => {
    setError('');
    setNotice('');
    try {
      const { filename, content, count } = await actions.exportOrdersCsv();
      const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setNotice(`CSV exportado (${count} órdenes).`);
    } catch (err) {
      setError(err.message);
    }
  };

  const filteredHistory = statusFilter ? history.filter((h) => h.status === statusFilter) : history;

  return (
    <div className="ui-root">
      <div className="ui-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <span className="frame-eyebrow">Auditoría y Monitoreo</span>
          <h1 className="frame-display ui-title">Órdenes, Historial y Logs</h1>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={view === 'orders' ? 'frame-btn-pill' : 'frame-btn-ghost'}
            style={{ padding: '10px 16px' }}
            onClick={() => setView('orders')}
          >
            Órdenes ({orders.length})
          </button>
          <button
            type="button"
            className={view === 'history' ? 'frame-btn-pill' : 'frame-btn-ghost'}
            style={{ padding: '10px 16px' }}
            onClick={() => setView('history')}
          >
            Historial ({history.length})
          </button>
          <button
            type="button"
            className={view === 'logs' ? 'frame-btn-pill' : 'frame-btn-ghost'}
            style={{ padding: '10px 16px' }}
            onClick={() => setView('logs')}
          >
            Logs ({logs.length})
          </button>
        </div>
      </div>

      {orderSummary && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px', marginBottom: '24px' }}>
          <div className="frame-card" style={{ padding: '16px 18px' }}>
            <div className="ui-sub">Órdenes Aprobadas</div>
            <div className="ui-mono" style={{ fontSize: '20px', color: '#4ade80', marginTop: '4px' }}>
              {orderSummary.approvedCount}
            </div>
          </div>
          <div className="frame-card" style={{ padding: '16px 18px' }}>
            <div className="ui-sub">Pendientes / 3DS</div>
            <div className="ui-mono" style={{ fontSize: '20px', color: '#fb923c', marginTop: '4px' }}>
              {orderSummary.pendingCount + orderSummary.pending3dsCount}
            </div>
          </div>
          <div className="frame-card" style={{ padding: '16px 18px' }}>
            <div className="ui-sub">Monto Confirmado</div>
            <div className="ui-mono" style={{ fontSize: '20px', marginTop: '4px' }}>
              {moneyFormat.format(orderSummary.approvedAmountMxn || 0)}
            </div>
          </div>
          <div className="frame-card" style={{ padding: '16px 18px' }}>
            <div className="ui-sub">Conmutaciones a Respaldo</div>
            <div className="ui-mono" style={{ fontSize: '20px', color: 'var(--color-iris-glow)', marginTop: '4px' }}>
              {orderSummary.fallbackUsedCount}
            </div>
          </div>
        </div>
      )}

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

      {view === 'orders' && (
        <div className="frame-card ui-table-card">
          <div className="ui-toolbar">
            <div className="ui-toolbar-title">Órdenes Persistidas ({orders.length})</div>
            <button type="button" className="frame-btn-ghost" disabled={orders.length === 0} onClick={handleExportCsv}>
              Exportar CSV
            </button>
          </div>
          <div className="ui-table-scroll">
            <table className="frame-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Orden / Código</th>
                  <th>Cuenta / RFC</th>
                  <th>Producto</th>
                  <th>Pago</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="ui-empty">
                      Aún no existen órdenes confirmadas o pendientes.
                    </td>
                  </tr>
                ) : (
                  orders.map((o) => (
                    <tr key={o.id}>
                      <td className="ui-mono ui-sub">{new Date(o.createdAt).toLocaleString('es-MX')}</td>
                      <td>
                        <div className="ui-mono ui-strong">{o.orderId || 'Pendiente'}</div>
                        <div className="ui-sub">{o.confirmationCode || o.mode}</div>
                      </td>
                      <td>
                        <div>{o.profileEmail}</div>
                        <div className="ui-mono ui-sub">{o.rfc}</div>
                      </td>
                      <td>
                        <div>{o.productName}</div>
                        <div className="ui-sub">
                          Cant: {o.quantity} • {moneyFormat.format(o.totalAmount || 0)}
                        </div>
                      </td>
                      <td className="ui-mono" style={{ fontSize: '12px' }}>
                        {o.bankCode} •••• {o.cardLast4}
                        {o.fallbackUsed && <span className="ui-tag">Respaldo</span>}
                      </td>
                      <td>
                        <StatusBadge status={o.paymentStatus} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {view === 'history' && (
        <div className="frame-card ui-table-card">
          <div className="ui-toolbar">
            <div className="ui-toolbar-title">Historial de Ejecuciones ({filteredHistory.length})</div>
            <div className="ui-toolbar-actions">
              <select
                className="frame-input-inner ui-select"
                style={{ width: 'auto', fontSize: '13px', padding: '6px 10px', border: '1px solid var(--color-charcoal)', borderRadius: '6px' }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">Todos los estados</option>
                <option value="completed">Completado</option>
                <option value="pending_3ds">Requiere 3DS</option>
                <option value="pending_payment">Pago pendiente</option>
                <option value="declined">Rechazado</option>
                <option value="failed">Error</option>
              </select>
              <button
                type="button"
                className="frame-btn-ghost"
                disabled={history.length === 0}
                onClick={() => actions.clearHistory().catch((err) => setError(err.message))}
              >
                Limpiar
              </button>
            </div>
          </div>
          <div className="ui-table-scroll">
            <table className="frame-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Cuenta</th>
                  <th>Producto</th>
                  <th>Estado</th>
                  <th>Motivo / Duración</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="ui-empty">
                      No hay registros para el filtro actual.
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map((item) => (
                    <tr key={item.id}>
                      <td className="ui-mono ui-sub">{new Date(item.createdAt).toLocaleString('es-MX')}</td>
                      <td>{item.profileEmail}</td>
                      <td>
                        <div>{item.productName}</div>
                        <div className="ui-sub ui-mono">{item.mode}</div>
                      </td>
                      <td>
                        <StatusBadge status={item.status} />
                      </td>
                      <td>
                        <div style={{ fontSize: '13px' }}>{item.reason || '—'}</div>
                        <div className="ui-mono ui-sub">{item.durationMs ? `${item.durationMs} ms` : ''}</div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {view === 'logs' && (
        <div className="frame-card ui-table-card">
          <div className="ui-toolbar">
            <div className="ui-toolbar-title">Logs Estructurados JSONL (Últimos {logs.length})</div>
          </div>
          <div className="ui-table-scroll" style={{ padding: '16px', fontFamily: 'var(--font-eyebrow)', fontSize: '12px' }}>
            {logs.length === 0 ? (
              <div className="ui-empty">Sin eventos recientes.</div>
            ) : (
              [...logs].reverse().map((entry, idx) => (
                <div
                  key={`${entry.ts}-${idx}`}
                  style={{
                    padding: '6px 10px',
                    borderBottom: '1px solid var(--color-charcoal)',
                    color: entry.level === 'error' ? '#ef4444' : entry.level === 'warn' ? '#fb923c' : 'var(--color-ash)',
                  }}
                >
                  <span style={{ color: 'var(--color-smoke)' }}>[{new Date(entry.ts).toLocaleTimeString('es-MX')}]</span>{' '}
                  <strong>{entry.level.toUpperCase()}</strong> ({entry.component}) {entry.event}{' '}
                  <span style={{ color: 'var(--color-smoke)' }}>{JSON.stringify(entry.meta)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}