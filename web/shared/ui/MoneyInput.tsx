import { useLayoutEffect, useRef, useState } from 'react';

const digits = (v: string) => v.replace(/[.,\s]/g, '');
export const parseMoney = (v: FormDataEntryValue | null) => Number(digits(String(v ?? '')));
const format = (raw: string) =>
  raw === '' || raw === '-' ? raw : Number(raw).toLocaleString('en-US');

type Props = {
  'aria-label'?: string;
  signed?: boolean;
  onBlur?: () => void;
  name?: string;
  value?: string;
  defaultValue?: number;
  onValue?: (raw: string) => void;
  min?: number;
  max?: number;
  required?: boolean;
  maxDigits?: number;
};

export function MoneyInput({
  'aria-label': label,
  signed = false,
  onBlur,
  name,
  value,
  defaultValue,
  onValue,
  min = signed ? -Number.MAX_SAFE_INTEGER : 0,
  max,
  required,
  maxDigits = 13,
}: Props) {
  const [local, setLocal] = useState(String(defaultValue ?? ''));
  const raw = value ?? local;
  const display = format(raw);
  const field = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState<{ at: number }>();
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.setCustomValidity(
      raw === '-'
        ? 'Nhập số tiền'
        : raw !== '' && Number(raw) < min
          ? 'Nhập ít nhất ' + format(String(min)) + 'đ'
          : max !== undefined && Number(raw) > max
            ? 'Tối đa ' + format(String(max)) + 'đ'
            : '',
    );
    if (caret && document.activeElement === el) el.setSelectionRange(caret.at, caret.at);
  }, [caret, raw, min, max]);
  return (
    <input
      ref={field}
      onBlur={onBlur}
      type="text"
      aria-label={label}
      inputMode={signed ? 'text' : 'numeric'}
      name={name}
      required={required}
      value={display}
      onKeyDown={(e) => {
        const el = e.currentTarget,
          pos = el.selectionStart;
        if (pos === null || pos !== el.selectionEnd || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === 'Backspace' && display[pos - 1] === ',')
          el.setSelectionRange(pos - 1, pos - 1);
        if (e.key === 'Delete' && display[pos] === ',') el.setSelectionRange(pos + 1, pos + 1);
      }}
      onChange={(e) => {
        const el = e.currentTarget;
        const next = digits(el.value);
        if (!(signed ? /^-?\d*$/ : /^\d*$/).test(next) || next.replace('-', '').length > maxDigits)
          return;
        const right = digits(el.value.slice(el.selectionStart ?? el.value.length)).length;
        const text = format(next);
        let at = text.length;
        for (let i = 0; i < right && at > 0;) {
          if (text[--at] !== ',') i++;
        }
        setCaret({ at });
        const normalized = digits(text);
        if (value === undefined) setLocal(normalized);
        onValue?.(normalized);
      }}
    />
  );
}
