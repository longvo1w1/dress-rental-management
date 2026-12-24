import type { ComponentProps } from 'react';
type Props = ComponentProps<'button'> & { variant?: 'primary' | 'outlined' };
export function Button({ variant = 'outlined', className = '', ...rest }: Props) {
  return <button type="button" className={['button', variant, className].join(' ')} {...rest} />;
}
