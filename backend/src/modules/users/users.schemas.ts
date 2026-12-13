import { z } from 'zod';

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

export const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+?[0-9]{10,15}$/, 'Enter a valid number with country code, e.g. +919876543210'));

const optionalPhone = z
  .union([z.literal(''), z.null(), phone])
  .optional()
  .transform((v) => (v ? v : null));

export const employmentType = z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'CONSULTANT']);

/** Interns and consultants can be converted to employees (admin only). */
export const convertSchema = z.object({
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT']).default('FULL_TIME'),
  designation: z.string().trim().min(2, 'Enter a designation').max(100).optional(),
  makeEmployee: z.boolean().default(false), // team member → Employee (can lead a team and assign tasks)
});

const profileFields = {
  fullName: z.string().trim().min(2, 'Enter the full name').max(120),
  employeeCode: z.string().trim().min(1, 'Enter an employee ID').max(40).regex(/^[A-Za-z0-9._-]+$/, 'Use letters, numbers, . _ or - only'),
  designation: z.string().trim().min(2, 'Enter a designation').max(100),
  email: z.string().trim().toLowerCase().email('Enter a valid email').max(254),
  whatsappNumber: phone,
  whatsappOptIn: z.boolean().default(false),
  joiningDate: z.coerce.date({ error: 'Choose a joining date' }),
  employmentType: employmentType.default('FULL_TIME'),
  phone: optionalPhone,
  address: optionalText(500),
  emergencyContact: optionalText(200),
  notes: optionalText(2000),
};

export const createUserSchema = z.object({
  ...profileFields,
  role: z.enum(['EMPLOYEE', 'SUB_USER']),
  managerId: z.string().uuid().optional(),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({ ...profileFields, managerId: z.string().uuid() })
  .partial();
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const listQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  role: z.enum(['EMPLOYEE', 'SUB_USER']).optional(),
  status: z.enum(['INVITED', 'ACTIVE', 'DEACTIVATED']).optional(),
  managerId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['name', 'joined', 'code', 'created']).default('name'),
});
