import { STATUS_LABELS } from '../data/botData';

const VARIANTS = {
  completed: 'badge-completed',
  approved: 'badge-completed',
  active: 'badge-completed',
  checking_out: 'badge-violet',
  warming: 'badge-violet',
  queued: 'badge-queue',
  scheduled: 'badge-queue',
  monitoring: 'badge-queue',
  pending_payment: 'badge-warning',
  pending: 'badge-warning',
  pending_3ds: 'badge-warning',
  declined: 'badge-warning',
  failed: 'badge-warning',
  unreachable: 'badge-warning',
  idle: 'badge-idle',
  cancelled: 'badge-idle',
  unknown: 'badge-idle',
};

export default function StatusBadge({ status }) {
  const key = String(status || 'idle').toLowerCase();
  const label = STATUS_LABELS[key] || status || 'Desconocido';
  const variant = VARIANTS[key] || 'badge-idle';
  return <span className={`frame-status-badge ${variant}`}>● {label}</span>;
}