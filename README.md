# CollectorBot — front y back separados

```
App_Bot/
├─ frontend/                React + Vite (interfaz)
│  └─ src/
│     ├─ api/               ÚNICO punto de contacto con el back (window.api o mockApi)
│     ├─ modules/           Login, Inicio, Tareas, Perfiles, Tarjetas, Historial, Ajustes
│     ├─ services/          useBotSimulator (simulación de tareas, sin red)
│     ├─ data/              botData (estados) y mockData (solo para el navegador)
│     ├─ components/        Sidebar, StatusBadge
│     └─ styles/            shared.css (módulos nuevos)
└─ backend/                 Electron (proceso principal)
   ├─ main.cjs, preload.cjs
   ├─ controllers/          canales IPC (solo exponen los canales: delegan en services)
   ├─ services/             reglas de negocio, validación y cifrado de tarjetas
   ├─ dao/                  lectura/escritura de JSON en la carpeta de datos del usuario
   └─ tests/                pruebas de los servicios (npm test)
```

Flujo de una acción: módulo → `src/api` → `window.api` (preload) → controller → service → dao → disco.

## Cómo correrlo

```bash
cd frontend && npm install
cd ../backend && npm install
npm run dev            # levanta Vite + Electron juntos (desde /backend)
```

- Solo la interfaz en el navegador: `cd frontend && npm run dev` (usa datos en memoria; no guarda nada).
- Pruebas del backend: `cd backend && npm test`
- Versión compilada: `cd frontend && npm run build`, luego `cd ../backend && npm start`.

## Qué cambió respecto a la versión anterior

- Perfiles, tarjetas, historial y ajustes se guardan en disco (`%APPDATA%` de la app) y se cargan al iniciar sesión.
- **Tarjetas:** número y CVV se cifran con `safeStorage` de Electron; el front solo recibe alias, banco, últimos 4 y vencimiento. Si el cifrado no está disponible, la tarjeta no se guarda.
- **Login:** contraseña local (hash scrypt). La primera vez se crea; después se verifica, con bloqueo de 30 s tras 5 intentos fallidos.
- **Estilos:** todo usa `frame-*` (antes varios módulos usaban `dub-*`, que nunca se cargaba porque `App.css` no estaba importado). `App.css` se eliminó.
- **Tareas / Inicio:** funcionan con un simulador (`useBotSimulator`): recorren los estados con datos de prueba, respetan el presupuesto y no pueden "cobrarse" dos veces. Las órdenes simuladas quedan en el historial marcadas como "Simulada".
- **Perfiles:** ahora incluyen dirección, código postal y tarjeta asignada; el proxy ya no es parte del perfil.

## Qué se dejó fuera a propósito

`bot.cjs` (automatización con `playwright-extra` + plugin stealth), `SecurityModule` (proxies y resolvedor de captchas), `BotController`, `BotService` y `NewsService` (estaban vacíos) y sus dependencias. Esa parte —evadir la detección de la tienda— no se migró ni se amplió.

## Pendiente

- Datos fiscales completos para CFDI (razón social, régimen fiscal, C.P. fiscal, uso de CFDI).
- Edición de perfiles y tarjetas (hoy solo se crean, se eliminan y se reasigna la tarjeta).
- Empaquetado con electron-builder.
