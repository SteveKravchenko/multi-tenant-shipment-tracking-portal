import { type ReactNode, useState } from 'react';

/**
 * A button that asks before doing something hard to undo. The question appears in place,
 * with the consequences spelled out, instead of a browser dialog.
 */
export function ConfirmAction({
  label,
  confirmLabel,
  children,
  onConfirm,
  danger = true,
  disabled,
}: {
  label: string;
  confirmLabel: string;
  children: ReactNode;
  onConfirm: () => Promise<unknown> | void;
  danger?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button
        type="button"
        className={danger ? 'danger-outline' : undefined}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {label}
      </button>
    );
  }
  return (
    <div className="confirm" role="group" aria-label={label}>
      <div className="confirm-text">{children}</div>
      <div className="confirm-actions">
        <button
          type="button"
          className={danger ? 'danger' : 'primary'}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
              setOpen(false);
            } catch {
              // The caller shows the error; the question stays open so it can be retried.
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Working…' : confirmLabel}
        </button>
        <button type="button" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
    </div>
  );
}
