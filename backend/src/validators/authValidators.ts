import { z } from 'zod';

export const accountEmail = z.string().trim().toLowerCase().email('Please provide a valid email address').max(254);
// bcrypt consumes at most 72 UTF-8 bytes.
const password = z.string().min(6, 'Password must be at least 6 characters')
  .refine(value => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes');

export const registerSchema = {
  body: z.object({
    name: z.string().trim().min(1, 'Name is required').max(100),
    email: accountEmail,
    password,
    confirmPassword: z.string().optional(),
  }).refine((d) => !d.confirmPassword || d.password === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  }),
};

export const loginSchema = {
  body: z.object({
    email: accountEmail,
    // No min length on login: don't leak password policy, just require presence
    password: z.string().min(1, 'Password is required').max(72),
  }),
};

export const updateProfileSchema = {
  body: z.object({
    name: z.string().trim().min(1, 'Name is required').max(100),
  }),
};

export const changePasswordSchema = {
  body: z.object({
    currentPassword: z.string().min(1, 'Current password is required').max(72),
    newPassword: password,
  }),
};

export const updatePreferencesSchema = {
  body: z.object({
    emailNotifications: z.boolean().optional(),
    workflowNotifications: z.boolean().optional(),
    autoRetryFailed: z.boolean().optional(),
  }),
};
