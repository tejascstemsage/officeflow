import { addDays, format, subDays } from 'date-fns';
import { detailsSchema, makeDetailsSchema } from './TaskFields';

const ymd = (d: Date) => format(d, 'yyyy-MM-dd');
const base = (overrides: Record<string, string> = {}) => ({
  title: 'Prepare robotics kits',
  description: 'Count parts',
  instructions: '',
  category: '',
  taskType: '',
  priority: 'MEDIUM' as const,
  effortHours: '',
  effortMinutes: '',
  startDate: ymd(new Date()),
  startTime: '',
  deadlineDate: ymd(addDays(new Date(), 2)),
  deadlineTime: '',
  ...overrides,
});

describe('task date validation', () => {
  it('allows tasks starting today or in the future', () => {
    expect(detailsSchema.safeParse(base()).success).toBe(true);
    expect(detailsSchema.safeParse(base({ deadlineDate: ymd(new Date()) })).success).toBe(true);
  });

  it('rejects backdated start dates and deadlines when assigning a task', () => {
    const yesterday = ymd(subDays(new Date(), 1));
    const r1 = detailsSchema.safeParse(base({ startDate: yesterday }));
    expect(r1.success).toBe(false);
    if (!r1.success) expect(r1.error.flatten().fieldErrors.startDate).toContain('Start date cannot be before today');

    const r2 = detailsSchema.safeParse(base({ startDate: yesterday, deadlineDate: yesterday }));
    expect(r2.success).toBe(false);
    if (!r2.success) expect(r2.error.flatten().fieldErrors.deadlineDate).toContain('Deadline cannot be before today');
  });

  it('allows editing an existing task with past dates without moving dates into a different past date', () => {
    const oldStart = ymd(subDays(new Date(), 5));
    const oldDeadline = ymd(subDays(new Date(), 2));
    const otherPast = ymd(subDays(new Date(), 3));
    const editSchema = makeDetailsSchema({ startDate: oldStart, deadlineDate: oldDeadline });

    expect(editSchema.safeParse(base({ startDate: oldStart, deadlineDate: oldDeadline, title: 'Updated title' })).success).toBe(true);
    expect(editSchema.safeParse(base({ startDate: oldStart, deadlineDate: ymd(addDays(new Date(), 1)) })).success).toBe(true);
    expect(editSchema.safeParse(base({ startDate: otherPast, deadlineDate: oldDeadline })).success).toBe(false);
    expect(editSchema.safeParse(base({ startDate: oldStart, deadlineDate: otherPast })).success).toBe(false);
  });
});
