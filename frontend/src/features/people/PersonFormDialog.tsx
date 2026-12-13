import { useEffect, useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { FieldError, Input, Label } from '@/components/ui/input';
import { NativeSelect, SearchableSelect } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage, fieldErrors } from '@/lib/api';
import { employmentLabel, useManagerOptions, usePersonMutations, type InviteResult, type Person, type PersonInput } from './api';

const phone = z.string().trim().regex(/^\+?[0-9\s()-]{10,20}$/, 'Include the country code, e.g. +91 98765 43210');
const schema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter the full name'),
    employeeCode: z.string().trim().min(1, 'Enter an employee ID').regex(/^[A-Za-z0-9._-]+$/, 'Letters, numbers, . _ - only'),
    designation: z.string().trim().min(2, 'Enter a designation'),
    email: z.string().trim().email('Enter a valid email'),
    whatsappNumber: phone,
    whatsappOptIn: z.boolean(),
    joiningDate: z.string().min(1, 'Choose a joining date'),
    employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'CONSULTANT']),
    phone: z.union([z.literal(''), phone]),
    address: z.string().max(500),
    emergencyContact: z.string().max(200),
    notes: z.string().max(2000),
    role: z.enum(['EMPLOYEE', 'SUB_USER']),
    managerId: z.string(),
  });
type Values = z.infer<typeof schema>;

/** Declared outside the form so inputs keep focus across re-renders. */
function F({ name, label, required, children, hint, wide, errors }: {
  name: string; label: string; required?: boolean; children: React.ReactNode; hint?: string; wide?: boolean; errors: Partial<Record<string, { message?: string }>>;
}) {
  return (
    <div className={wide ? 'space-y-1.5 sm:col-span-2' : 'space-y-1.5'}>
      <Label htmlFor={name}>{label}{required && <span className="text-danger-ink"> *</span>}</Label>
      {children}
      {hint && !errors[name] && <p className="text-xs text-muted-foreground">{hint}</p>}
      <FieldError message={errors[name]?.message} />
    </div>
  );
}

export type FormMode = { scope: 'admin' | 'employee'; person?: Person; defaultManagerId?: string };

/** Add/edit form shared by the admin directory and an employee's My Team page. */
export function PersonFormDialog({ open, onClose, mode, onInvite }: {
  open: boolean; onClose: () => void; mode: FormMode; onInvite: (r: InviteResult, name: string) => void;
}) {
  const editing = mode.person;
  const isAdmin = mode.scope === 'admin';
  const { data: managers = [] } = useManagerOptions(isAdmin && open);
  const { create, update } = usePersonMutations();

  const defaults = useMemo<Values>(() => ({
    fullName: editing?.full_name ?? '', employeeCode: editing?.employee_code ?? '', designation: editing?.designation ?? '',
    email: editing?.email ?? '', whatsappNumber: editing?.whatsapp_number ?? '',
    whatsappOptIn: editing?.whatsapp_opt_in ?? false,
    joiningDate: editing?.joining_date?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
    employmentType: editing?.employment_type ?? 'FULL_TIME', phone: editing?.phone ?? '', address: editing?.address ?? '',
    emergencyContact: editing?.emergency_contact ?? '', notes: editing?.notes ?? '',
    role: editing?.role ?? (isAdmin && !mode.defaultManagerId ? 'EMPLOYEE' : 'SUB_USER'),
    managerId: editing?.manager_id ?? mode.defaultManagerId ?? '',
  }), [editing, isAdmin, mode.defaultManagerId]);

  const { register, handleSubmit, control, watch, reset, setError, formState: { errors, isSubmitting } } =
    useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaults });
  useEffect(() => { if (open) reset(defaults); }, [open, defaults, reset]);

  const role = watch('role');

  const onSubmit = async (v: Values) => {
    if (isAdmin && v.role === 'SUB_USER' && !v.managerId) return setError('managerId', { message: 'Choose who they report to' });
    const payload: PersonInput = {
      ...v, phone: v.phone || null, address: v.address || null,
      emergencyContact: v.emergencyContact || null, notes: v.notes || null, managerId: v.managerId || undefined,
    };
    try {
      if (editing) {
        const { role: _r, ...rest } = payload;
        if (!(isAdmin && editing.role === 'SUB_USER')) delete rest.managerId;
        await update.mutateAsync({ id: editing.id, ...rest });
        toast.success('Details saved');
      } else {
        const r = await create.mutateAsync(isAdmin ? payload : { ...payload, role: 'SUB_USER' });
        toast.success(r.emailSent ? `Invitation emailed to ${v.email}` : `${v.fullName} added`);
        if (!r.emailSent) onInvite(r, v.fullName);
      }
      onClose();
    } catch (e) {
      const fe = fieldErrors(e);
      Object.entries(fe).forEach(([k, m]) => setError(k as keyof Values, { message: m }));
      toast.error(Object.keys(fe).length ? 'Please fix the highlighted fields' : errorMessage(e));
    }
  };

  const inv = (n: keyof Values) => ({ id: n, 'aria-invalid': !!errors[n] });

  const title = editing ? `Edit ${editing.full_name}` : isAdmin ? 'Add team member' : 'Add to my team';
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={title} className="max-w-2xl"
      description={editing ? undefined : 'They\'ll get an invitation to set their own password. No temporary passwords are created.'}
      footer={<><Button variant="outline" onClick={onClose} disabled={isSubmitting}>Cancel</Button><Button form="person-form" type="submit" loading={isSubmitting}>{editing ? 'Save changes' : 'Add & send invite'}</Button></>}>
      <form id="person-form" onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-4 sm:grid-cols-2">
        {isAdmin && !editing && (
          <F errors={errors} name="role" label="Account type" required wide>
            <div className="grid grid-cols-2 gap-2">
              {([['EMPLOYEE', 'Employee', 'Leads a team, assigns tasks'], ['SUB_USER', 'Team member / intern', 'Reports to an employee']] as const).map(([v, l, d]) => (
                <label key={v} className={`cursor-pointer rounded-md border p-3 text-sm transition-colors ${role === v ? 'border-primary bg-accent' : 'hover:bg-muted'}`}>
                  <input type="radio" value={v} className="sr-only" {...register('role')} />
                  <span className="block font-medium">{l}</span><span className="text-xs text-muted-foreground">{d}</span>
                </label>
              ))}
            </div>
          </F>
        )}
        {isAdmin && role === 'SUB_USER' && (!editing || editing.role === 'SUB_USER') && (
          <F errors={errors} name="managerId" label="Reports to" required wide hint={editing ? 'Changing this moves them to another employee\'s team.' : undefined}>
            <Controller control={control} name="managerId" render={({ field }) => (
              <SearchableSelect id="managerId" value={field.value} onChange={field.onChange} invalid={!!errors.managerId} placeholder="Choose an employee"
                options={managers.map((m) => ({ value: m.id, label: m.full_name, hint: m.employee_code }))} />
            )} />
          </F>
        )}
        <F errors={errors} name="fullName" label="Full name" required><Input {...inv('fullName')} {...register('fullName')} /></F>
        <F errors={errors} name="employeeCode" label="Employee ID" required><Input {...inv('employeeCode')} placeholder="e.g. SS-024" {...register('employeeCode')} /></F>
        <F errors={errors} name="designation" label="Designation" required><Input {...inv('designation')} placeholder="e.g. Robotics Trainer" {...register('designation')} /></F>
        <F errors={errors} name="email" label="Email" required hint={editing ? "Changing it signs them out; they sign in with the new email." : "Used to sign in and receive notifications."}><Input type="email" {...inv('email')} {...register('email')} /></F>
        <F errors={errors} name="whatsappNumber" label="WhatsApp number" required><Input type="tel" {...inv('whatsappNumber')} placeholder="+91 98765 43210" {...register('whatsappNumber')} /></F>
        <F errors={errors} name="phone" label="Phone (if different)"><Input type="tel" {...inv('phone')} {...register('phone')} /></F>
        <F errors={errors} name="joiningDate" label="Joining date" required><Input type="date" {...inv('joiningDate')} {...register('joiningDate')} /></F>
        <F errors={errors} name="employmentType" label="Employment type" required>
          <NativeSelect {...inv('employmentType')} {...register('employmentType')}>
            {Object.entries(employmentLabel).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </NativeSelect>
        </F>
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="mt-0.5 size-4 accent-[hsl(var(--primary))]" {...register('whatsappOptIn')} />
          <span>They agree to receive task notifications on WhatsApp <span className="text-muted-foreground">(only used if WhatsApp is enabled for the organization)</span></span>
        </label>
        <details className="sm:col-span-2" open={Boolean(editing?.address || editing?.emergency_contact || editing?.notes)}>
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">Optional details</summary>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <F errors={errors} name="emergencyContact" label="Emergency contact"><Input {...inv('emergencyContact')} placeholder="Name, relation, number" {...register('emergencyContact')} /></F>
            <F errors={errors} name="address" label="Address"><Input {...inv('address')} {...register('address')} /></F>
            <F errors={errors} name="notes" label="Notes" wide><Textarea {...inv('notes')} rows={3} {...register('notes')} /></F>
          </div>
        </details>
      </form>
    </Dialog>
  );
}
