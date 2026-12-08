import { z } from 'zod';
/** Mirrors the backend rule so users see problems before submitting (the backend still enforces it). */
export const newPassword = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/[0-9]/, 'Include at least one number');

export const withConfirm = <T extends z.ZodRawShape>(shape: T) =>
  z.object({ ...shape, password: newPassword, confirm: z.string() }).refine((v) => (v as { password: string }).password === (v as { confirm: string }).confirm, {
    message: "Passwords don't match",
    path: ['confirm'],
  });
