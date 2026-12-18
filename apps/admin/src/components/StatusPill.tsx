const LABELS: Record<string, string> = {
  ACTIVE: 'Active',
  INACTIVE: 'Deactivated',
  INVITED: 'Invited',
  DEACTIVATED: 'Deactivated',
};

export function StatusPill({ status }: { status: string }) {
  return <span className={`pill pill-${status.toLowerCase()}`}>{LABELS[status] ?? status}</span>;
}
