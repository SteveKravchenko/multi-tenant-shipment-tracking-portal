import { type ShipmentStatus } from '@portal/shared';
import { statusLabel } from '../lib/format';

export function StatusBadge({ status, isLate }: { status: ShipmentStatus; isLate: boolean }) {
  const late = isLate && status !== 'DELIVERED' && status !== 'CANCELLED';
  return (
    <span className="status-cell">
      <span className={`badge badge-${status.toLowerCase()}`}>{statusLabel(status)}</span>
      {late && <span className="badge badge-late">Running late</span>}
    </span>
  );
}
