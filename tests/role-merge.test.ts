import { describe, expect, it } from 'vitest';
import { defaultRoles } from '../shared/permissions';
import { getRoleDescription, getRoleLabel } from '../web/features/rbac/roleLabels';

describe('Unified receptionist role', () => {
  it('contains every legacy cashier and warehouse permission', () => {
    const receptionist = new Set(defaultRoles.RECEPTIONIST);
    for (const permission of [...defaultRoles.CASHIER, ...defaultRoles.WAREHOUSE])
      expect(receptionist.has(permission), `missing ${permission}`).toBe(true);
  });

  it('does not inherit payroll, executive finance or RBAC administration', () => {
    expect(defaultRoles.RECEPTIONIST.some((permission) => permission.startsWith('payroll.'))).toBe(false);
    expect(defaultRoles.RECEPTIONIST.some((permission) => permission.startsWith('finance.'))).toBe(false);
    expect(defaultRoles.RECEPTIONIST.some((permission) => permission.startsWith('executive.'))).toBe(false);
    expect(defaultRoles.RECEPTIONIST.some((permission) => permission.startsWith('roles.'))).toBe(false);
    expect(defaultRoles.RECEPTIONIST.some((permission) => permission.startsWith('settings.'))).toBe(false);
  });

  it('uses one Vietnamese operating-role identity', () => {
    expect(getRoleLabel('RECEPTIONIST')).toBe('Lễ tân / Thu ngân / Kho');
    expect(getRoleDescription('RECEPTIONIST')).toContain('công nợ');
  });
});
