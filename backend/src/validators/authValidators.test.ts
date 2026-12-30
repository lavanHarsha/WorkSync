import { describe, expect, it } from 'vitest';
import { changePasswordSchema, registerSchema } from './authValidators';

describe('password length', () => {
  it('accepts 72 UTF-8 bytes and rejects passwords that bcrypt would truncate', () => {
    const base = { name: 'Test User', email: 'user@example.test' };
    expect(registerSchema.body.safeParse({ ...base, password: 'é'.repeat(36) }).success).toBe(true);
    expect(registerSchema.body.safeParse({ ...base, password: 'é'.repeat(37) }).success).toBe(false);
    expect(changePasswordSchema.body.safeParse({
      currentPassword: 'existing-password',
      newPassword: 'é'.repeat(37),
    }).success).toBe(false);
  });
});
