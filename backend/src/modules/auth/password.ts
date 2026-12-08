import { hash, verify, Algorithm } from '@node-rs/argon2';
import { z } from 'zod';

// OWASP-recommended Argon2id parameters (19 MiB, 2 iterations).
const opts = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (plain: string) => hash(plain, opts);
export const verifyPassword = async (hashed: string, plain: string) => {
  try {
    return await verify(hashed, plain);
  } catch {
    return false;
  }
};

// Used when the email doesn't exist so response timing doesn't reveal which accounts exist.
let dummy: Promise<string> | null = null;
export const burnTime = async (plain: string) => {
  dummy ??= hashPassword('timing-equaliser-not-a-real-password');
  await verifyPassword(await dummy, plain);
};

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/[0-9]/, 'Include at least one number');
