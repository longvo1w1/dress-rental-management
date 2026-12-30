// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MoneyInput, parseMoney } from '../web/shared/ui/MoneyInput';
afterEach(cleanup);
it('formats at input time and submits whole VND', () => {
  render(
    <form>
      <MoneyInput name="amount" min={1} max={500000} required />
    </form>,
  );
  const input = screen.getByRole('textbox') as HTMLInputElement;
  input.focus();
  for (const [raw, expected] of [
    ['3000', '3,000'],
    ['450.000', '450,000'],
    ['1,000,000', '1,000,000'],
    ['', ''],
  ]) {
    fireEvent.change(input, { target: { value: raw } });
    expect(input.value).toBe(expected);
    expect(parseMoney(new FormData(input.form!).get('amount'))).toBe(
      Number(expected.replaceAll(',', '')),
    );
    expect(input.checkValidity()).toBe(raw === '3000' || raw === '450.000');
  }
});
it('preserves negative payroll adjustments and rejects incomplete amounts', () => {
  render(<MoneyInput signed defaultValue={-51000} />);
  const input = screen.getByRole('textbox') as HTMLInputElement;
  expect(input.value).toBe('-51,000');
  fireEvent.change(input, { target: { value: '-' } });
  expect(input.checkValidity()).toBe(false);
  fireEvent.change(input, { target: { value: '-3000' } });
  expect(input.value).toBe('-3,000');
  expect(parseMoney(input.value)).toBe(-3000);
});
