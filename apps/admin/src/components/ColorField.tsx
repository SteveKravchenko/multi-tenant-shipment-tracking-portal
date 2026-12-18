import {
  contrastWithWhite,
  isHexColor,
  MIN_CONTRAST_WITH_WHITE,
  normalizeHexColor,
  validateAccentColor,
} from '@portal/shared';

/** Accent color picker with the live contrast check the API also enforces. */
export function ColorField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const valid = isHexColor(value);
  const check = validateAccentColor(value);
  const ratio = valid ? contrastWithWhite(normalizeHexColor(value)) : null;
  return (
    <div className="field">
      <label htmlFor="accentColor">Accent color</label>
      <div className="color-row">
        <input
          type="color"
          aria-label="Pick accent color"
          value={valid ? normalizeHexColor(value) : '#000000'}
          onChange={(e) => onChange(e.target.value)}
        />
        <input
          id="accentColor"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          aria-describedby="accentColor-help"
          aria-invalid={!check.ok}
        />
      </div>
      <p
        id="accentColor-help"
        className={check.ok ? 'hint ok' : 'hint bad'}
        role={check.ok ? undefined : 'alert'}
      >
        {check.ok
          ? `Contrast with white text: ${ratio!.toFixed(2)}:1. Readable.`
          : (error ?? check.reason)}
      </p>
      <p className="hint muted">
        Used for the header, buttons and emails, always with white text, so it needs at least{' '}
        {MIN_CONTRAST_WITH_WHITE}:1 contrast.
      </p>
    </div>
  );
}
