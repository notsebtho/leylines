import { forwardRef, useEffect, useId, useMemo, useState } from 'react';
import { formatZoneDisplay, searchZones, type Zone } from '../shared/zones';
import { ZoneBadge } from './ZoneBadge';

interface Props {
  label: string;
  value: Zone | null;
  onChange: (z: Zone | null) => void;
  placeholder?: string;
  onPicked?: () => void;
}

/** Type a few letters or a Roads code (e.g. "RR-225", "225"), pick from the list. Arrow keys + Enter, or tap. */
export const ZonePicker = forwardRef<HTMLInputElement, Props>(function ZonePicker(
  { label, value, onChange, placeholder, onPicked },
  ref,
) {
  const displayValue = formatZoneDisplay(value);
  const [text, setText] = useState(displayValue);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const id = useId();
  useEffect(() => setText(formatZoneDisplay(value)), [value]);
  const options = useMemo(
    () => (open && text && text !== displayValue ? searchZones(text, { limit: 6 }) : []),
    [text, open, displayValue],
  );
  useEffect(() => setHi(0), [text]);

  const pick = (z: Zone) => {
    onChange(z);
    setText(formatZoneDisplay(z));
    setOpen(false);
    onPicked?.();
  };

  return (
    <label className="field picker">
      <span>{label}</span>
      <input
        ref={ref}
        role="combobox"
        aria-expanded={options.length > 0}
        aria-controls={id}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={text}
        placeholder={placeholder}
        onFocus={(e) => { setOpen(true); e.target.select(); }}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={(e) => { setText(e.target.value); setOpen(true); if (!e.target.value) onChange(null); }}
        onKeyDown={(e) => {
          if (!options.length) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => (h + 1) % options.length); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => (h - 1 + options.length) % options.length); }
          else if (e.key === 'Enter' || e.key === 'Tab') { if (e.key === 'Enter') e.preventDefault(); pick(options[hi]); }
          else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {options.length > 0 && (
        <ul className="options" id={id} role="listbox">
          {options.map((z, i) => (
            <li
              key={z.id}
              role="option"
              aria-selected={i === hi}
              className={i === hi ? 'hi' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(z); }}
            >
              <ZoneBadge zone={z} />
            </li>
          ))}
        </ul>
      )}
    </label>
  );
});
