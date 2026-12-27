export const TASK_STATUS = Object.freeze({
  IDLE: 'idle',
  QUEUED: 'queued',
  SCHEDULED: 'scheduled',
  WARMING: 'warming',
  MONITORING: 'monitoring',
  CHECKING_OUT: 'checking_out',
  COMPLETED: 'completed',
  PENDING_PAYMENT: 'pending_payment',
  PENDING_3DS: 'pending_3ds',
  DECLINED: 'declined',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

export const ACTIVE_TASK_STATUSES = [
  TASK_STATUS.QUEUED,
  TASK_STATUS.SCHEDULED,
  TASK_STATUS.WARMING,
  TASK_STATUS.MONITORING,
  TASK_STATUS.CHECKING_OUT,
];

export const STARTABLE_TASK_STATUSES = [
  TASK_STATUS.IDLE,
  TASK_STATUS.FAILED,
  TASK_STATUS.DECLINED,
  TASK_STATUS.CANCELLED,
];

export const STATUS_LABELS = Object.freeze({
  idle: 'En espera',
  queued: 'En cola',
  scheduled: 'Programada',
  warming: 'Pre-calentando',
  monitoring: 'Monitoreando',
  checking_out: 'Pagando',
  completed: 'Completado',
  pending_payment: 'Pago pendiente',
  pending_3ds: 'Requiere 3DS',
  declined: 'Rechazado',
  failed: 'Error',
  cancelled: 'Cancelada',
  approved: 'Aprobado',
  pending: 'Pendiente',
  active: 'Activo',
  unreachable: 'Sin respuesta',
  unknown: 'Sin probar',
});

export const SUPPORTED_BANKS = [
  { code: 'BBVA', label: 'BBVA México (Digital / Tokenizado)' },
  { code: 'SANTANDER', label: 'Santander México' },
  { code: 'SCOTIABANK', label: 'Scotiabank México' },
  { code: 'NU', label: 'Nu México (Virtual / CVV fijo)' },
];

export const CVV_MODES = [
  { value: 'fixed', label: 'CVV fijo (cifrado en bóveda)' },
  { value: 'tokenized', label: 'Tokenizado / pasarela' },
];

export const SHIPPING_METHODS = [
  { value: 'standard', label: 'Estándar' },
  { value: 'express', label: 'Express' },
];

export const MX_STATES = [
  'Aguascalientes',
  'Baja California',
  'Baja California Sur',
  'Campeche',
  'Chiapas',
  'Chihuahua',
  'Ciudad de México',
  'Coahuila',
  'Colima',
  'Durango',
  'Estado de México',
  'Guanajuato',
  'Guerrero',
  'Hidalgo',
  'Jalisco',
  'Michoacán',
  'Morelos',
  'Nayarit',
  'Nuevo León',
  'Oaxaca',
  'Puebla',
  'Querétaro',
  'Quintana Roo',
  'San Luis Potosí',
  'Sinaloa',
  'Sonora',
  'Tabasco',
  'Tamaulipas',
  'Tlaxcala',
  'Veracruz',
  'Yucatán',
  'Zacatecas',
];

export const DEFAULT_SETTINGS_UI = Object.freeze({
  executionMode: 'simulation',
  maxConcurrency: 10,
  maxMemoryMb: 2048,
  warmupLeadSeconds: 120,
  pollIntervalMs: 1200,
  maxRetries: 4,
  baseBackoffMs: 750,
  maxBackoffMs: 12000,
  globalBudgetLimitMxn: 25000,
  perAccountBudgetLimitMxn: 3500,
  maxUnitsPerProduct: 2,
  blockHeavyAssets: true,
  headless: true,
  browserChannel: 'msedge',
  desktopNotifications: true,
  webhookUrl: '',
});

export const moneyFormat = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
});