import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { errorMessage } from '@/lib/api';
import { employmentLabel, usePersonMutations, type Person } from './api';

/** Admin: convert an intern or consultant to an employee (optionally promoting a team member to Employee). */
export function ConvertDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const m = usePersonMutations();
  const [employmentType, setType] = useState<'FULL_TIME' | 'PART_TIME' | 'CONTRACT'>('FULL_TIME');
  const [designation, setDesignation] = useState(person.designation ?? '');
  const [makeEmployee, setMakeEmployee] = useState(false);
  const member = person.role === 'SUB_USER';
  const from = employmentLabel[person.employment_type].toLowerCase();

  const submit = async () => {
    if (designation.trim().length < 2) { toast.error('Enter a designation'); return; }
    try {
      await m.convert.mutateAsync({ id: person.id, employmentType, designation: designation.trim(), makeEmployee: member && makeEmployee });
      toast.success(`${person.full_name} is now ${member && makeEmployee ? 'an Employee' : `a ${employmentLabel[employmentType].toLowerCase()} employee`}`);
      onClose();
    } catch (e) { toast.error(errorMessage(e)); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Convert ${person.full_name} to employee`}
      description={`They're currently ${/^[aeiou]/.test(from) ? 'an' : 'a'} ${from}. Their tasks, history and sign-in stay the same.`}
      footer={<><Button variant="outline" onClick={onClose} disabled={m.convert.isPending}>Cancel</Button><Button onClick={submit} loading={m.convert.isPending}>Convert</Button></>}>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="cv-type" className="text-sm font-medium">New employment type</label>
          <NativeSelect id="cv-type" value={employmentType} onChange={(e) => setType(e.target.value as typeof employmentType)}>
            <option value="FULL_TIME">Full-time</option>
            <option value="PART_TIME">Part-time</option>
            <option value="CONTRACT">Contract</option>
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="cv-des" className="text-sm font-medium">Designation</label>
          <Input id="cv-des" value={designation} onChange={(e) => setDesignation(e.target.value)} maxLength={100} placeholder="e.g. Robotics Trainer" />
        </div>
        {member && (
          <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-[hsl(var(--primary))]" checked={makeEmployee} onChange={(e) => setMakeEmployee(e.target.checked)} />
            <span>
              <span className="font-medium">Also make them an Employee</span>
              <span className="block text-muted-foreground">
                They'll leave {person.manager_name ? `${person.manager_name}'s` : 'their'} team, report to you, and be able to lead their own team and assign tasks. They'll need to sign in again.
              </span>
            </span>
          </label>
        )}
      </div>
    </Dialog>
  );
}
