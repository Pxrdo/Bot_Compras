export default function Sidebar({ activeTab, setActiveTab, onLogout, isExpanded, setIsExpanded }) {
  const navItems = [
    { id: 'home', icon: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', label: 'Centro de Control' },
    { id: 'tasks', icon: 'M13 2L3 14h9l-1 8 10-12h-9l1-8z', label: 'Monitor Lanzamientos' },
    { id: 'profiles', icon: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', label: 'Perfiles y RFC' },
    { id: 'cards', icon: 'M2 10h20 M2 6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z', label: 'Bóveda Tarjetas' },
    { id: 'settings', icon: 'M4 21v-7 M4 10V3 M12 21v-9 M12 8V3 M20 21v-5 M20 12V3 M1 14h6 M9 8h6 M17 16h6', label: 'Ajustes' },
    { id: 'history', icon: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z', label: 'Historial Compras' }
  ];

  return (
    <aside className={`frame-sidebar ${isExpanded ? 'expanded' : 'collapsed'}`}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '32px', alignItems: isExpanded ? 'flex-start' : 'center', width: '100%' }}>
        
        {/* Toggle y Logo */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: isExpanded ? 'space-between' : 'center', width: '100%', padding: isExpanded ? '0 16px' : '0' }}>
          {isExpanded && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: '#fcfcfc', color: '#0a0a13', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '16px' }}>C</div>
              <span style={{ fontWeight: 600, fontSize: '15px', color: 'var(--color-carbon-vellum)' }}>CollectorBot</span>
            </div>
          )}
          <button className="frame-toggle-btn" onClick={() => setIsExpanded(!isExpanded)} aria-label={isExpanded ? 'Contraer menú' : 'Expandir menú'}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              {isExpanded ? <path d="M15 18l-6-6 6-6" /> : <path d="M9 18l6-6-6-6" />}
            </svg>
          </button>
        </div>

        {/* Menú Dinámico */}
        <nav style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%', alignItems: isExpanded ? 'flex-start' : 'center' }}>
          {navItems.map(item => (
            <button key={item.id} className={`frame-nav-item ${activeTab === item.id ? 'active' : ''}`} onClick={() => setActiveTab(item.id)} aria-label={item.label} aria-current={activeTab === item.id ? 'page' : undefined}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d={item.icon} />
              </svg>
              <span className="frame-nav-label">{item.label}</span>
              <span className="frame-tooltip">{item.label}</span>
            </button>
          ))}
        </nav>
      </div>

      {/* Botón de Logout */}
      <button className="frame-nav-item" onClick={onLogout} style={{ width: isExpanded ? 'calc(100% - 32px)' : '44px', margin: isExpanded ? '0 16px' : '0' }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4 M16 17l5-5-5-5 M21 12H9" />
        </svg>
        <span className="frame-nav-label">Cerrar Sesión</span>
        <span className="frame-tooltip">Cerrar Sesión</span>
      </button>
    </aside>
  );
}