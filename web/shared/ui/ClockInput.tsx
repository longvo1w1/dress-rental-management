import { useEffect, useRef, useState, type ChangeEvent, type InputHTMLAttributes } from 'react';
import "../styles/clock-input.css";

type Props = InputHTMLAttributes<HTMLInputElement>;
const text = (value: Props['value']) => (value == null ? '' : String(value));

function TimeInput({ value, defaultValue, onChange, min, max, step, ...props }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(text(value ?? defaultValue));
  useEffect(() => {
    if (value !== undefined) setDraft(text(value));
  }, [value]);
  const validate = (node: HTMLInputElement) => {
    const native = document.createElement('input');
    native.type = 'time';
    native.min = String(min ?? '');
    native.max = String(max ?? '');
    native.step = String(step ?? 60);
    native.value = node.value;
    const valid = !node.value || (native.value === node.value && native.validity.valid);
    node.setCustomValidity(
      valid ? '' : 'Nhập giờ 24h hợp lệ (HH:mm), trong khoảng và bước giờ cho phép.',
    );
    return valid;
  };
  useEffect(() => {
    if (input.current) validate(input.current);
  }, [value, draft, min, max, step]);
  useEffect(() => {
    const node = input.current,
      form = node?.form;
    const reset = () => node?.setCustomValidity('');
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, []);
  return (
    <input
      {...props}
      ref={input}
      type="text"
      data-clock-input="time"
      lang="en-GB"
      placeholder={props.placeholder ?? 'HH:mm'}
      autoComplete="off"
      spellCheck={false}
      pattern="([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9](\.[0-9]{1,3})?)?"
      value={value === undefined ? undefined : draft}
      defaultValue={value === undefined ? defaultValue : undefined}
      onChange={(event) => {
        setDraft(event.target.value);
        if (validate(event.target)) onChange?.(event);
      }}
    />
  );
}

function LocalDateTimeInput({
  value,
  defaultValue,
  onChange,
  name,
  min,
  max,
  step,
  required,
  disabled,
  readOnly,
  id,
  className,
  style,
  ...props
}: Props) {
  const initial = text(value ?? defaultValue);
  const [parts, setParts] = useState(() => initial.split('T'));
  const hidden = useRef<HTMLInputElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const [day = '', clock = ''] = parts;
  const combined = day && clock ? `${day}T${clock}` : '';
  useEffect(() => {
    if (value !== undefined) setParts(text(value).split('T'));
  }, [value]);
  useEffect(() => {
    if (value !== undefined) return;
    const form = hidden.current?.form;
    const reset = () => setParts(text(defaultValue).split('T'));
    form?.addEventListener('reset', reset);
    return () => form?.removeEventListener('reset', reset);
  }, [value, defaultValue]);
  useEffect(() => {
    const node = time.current?.querySelector('input');
    if (!node) return;
    const native = document.createElement('input');
    native.type = 'datetime-local';
    native.min = String(min ?? '');
    native.max = String(max ?? '');
    native.step = String(step ?? 60);
    native.value = combined;
    // Preserve an invalid time draft's own error; range errors apply to complete values.
    if (node.value === clock)
      node.setCustomValidity(
        !combined || native.validity.valid
          ? ''
          : 'Ngày và giờ nằm ngoài khoảng hoặc bước giờ cho phép.',
      );
  }, [combined, clock, min, max, step]);
  const change = (event: ChangeEvent<HTMLInputElement>, next: string[]) => {
    setParts(next);
    const nextValue = next[0] && next[1] ? `${next[0]}T${next[1]}` : '';
    if (hidden.current) {
      hidden.current.value = nextValue;
      onChange?.({ ...event, target: hidden.current, currentTarget: hidden.current });
    }
  };
  const mustComplete = required || Boolean(day || clock);
  return (
    <span className={`clock-date-time ${className ?? ''}`} style={style}>
      <input
        {...props}
        id={id}
        type="date"
        value={day}
        min={min === undefined ? undefined : String(min).split('T')[0]}
        max={max === undefined ? undefined : String(max).split('T')[0]}
        aria-label={props['aria-label'] ? `${props['aria-label']} · Ngày` : undefined}
        required={mustComplete}
        disabled={disabled}
        readOnly={readOnly}
        onChange={(event) => change(event, [event.target.value, clock])}
      />
      <span ref={time}>
        <TimeInput
          value={clock}
          aria-label={props['aria-label'] ? `${props['aria-label']} · Giờ (24h)` : 'Giờ (24h)'}
          required={mustComplete}
          disabled={disabled}
          readOnly={readOnly}
          step={step}
          onChange={(event) => change(event, [day, event.target.value])}
        />
      </span>
      <input ref={hidden} type="hidden" name={name} value={combined} disabled={disabled} />
    </span>
  );
}

// Non-clock fields retain native behavior; existing ISO-local form payloads are unchanged.
export function ClockInput(props: Props) {
  if (props.type === 'time') return <TimeInput {...props} />;
  if (props.type === 'datetime-local') return <LocalDateTimeInput {...props} />;
  return <input {...props} />;
}
