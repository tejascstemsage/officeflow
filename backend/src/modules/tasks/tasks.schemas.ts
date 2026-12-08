import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max);
const optional = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

/** Google Drive / Docs links only; we never assume they're publicly accessible. */
export const driveUrl = z
  .string()
  .trim()
  .url('Enter a full link starting with https://')
  .refine((u) => {
    try {
      const { protocol, hostname } = new URL(u);
      return protocol === 'https:' && ['drive.google.com', 'docs.google.com'].includes(hostname);
    } catch {
      return false;
    }
  }, 'Only Google Drive or Google Docs links (https://drive.google.com/… or https://docs.google.com/…)');

const timing = {
  startAt: z.coerce.date({ error: 'Choose a start date' }),
  startTimeSet: z.boolean().default(false),
  deadlineAt: z.coerce.date({ error: 'Choose a deadline' }),
  deadlineTimeSet: z.boolean().default(false),
};

const details = {
  title: text(200).min(3, 'Title must be at least 3 characters'),
  description: text(10_000).default(''),
  instructions: optional(5000),
  category: optional(60),
  taskType: optional(60),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  estimatedMinutes: z.coerce.number().int().positive().max(100_000).optional().nullable().transform((v) => v ?? null),
};

export const createTaskSchema = z
  .object({
    ...details,
    ...timing,
    assigneeIds: z.array(z.string().uuid()).min(1, 'Choose at least one assignee').max(50),
    driveLinks: z.array(driveUrl).max(20).default([]),
  })
  .refine((v) => v.deadlineAt >= v.startAt, { path: ['deadlineAt'], message: 'Deadline must be on or after the start' });

export const updateTaskSchema = z
  .object({ ...details, ...timing })
  .partial()
  .refine((v) => !(v.startAt && v.deadlineAt) || v.deadlineAt >= v.startAt, { path: ['deadlineAt'], message: 'Deadline must be on or after the start' });

export const listSchema = z.object({
  view: z.enum(['all', 'managed']).default('managed'),
  search: z.string().trim().max(100).optional(),
  status: z.enum(['PENDING', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED']).optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
  overdue: z.enum(['true', 'false']).optional(),
  assigneeId: z.string().uuid().optional(),
  creatorId: z.string().uuid().optional(),
  createdFrom: z.coerce.date().optional(),
  createdTo: z.coerce.date().optional(),
  deadlineFrom: z.coerce.date().optional(),
  deadlineTo: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['deadline', 'created', 'priority']).default('deadline'),
});

export const myListSchema = z.object({
  bucket: z.enum(['active', 'overdue', 'completed', 'all']).default('active'),
  search: z.string().trim().max(100).optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
