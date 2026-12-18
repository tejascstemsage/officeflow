import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, Skeleton } from '@/components/ui/feedback';
import { Input, Label } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useNotificationMutations, useOrgSettings, usePrefs } from './api';

function Toggle({ id, label, hint, checked, disabled, onChange }: { id: string; label: string; hint?: React.ReactNode; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className={cn('flex items-start justify-between gap-4 py-3', disabled && 'opacity-60')}>
      <label htmlFor={id} className="space-y-0.5"><span className="block text-sm font-medium">{label}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</label>
      <button id={id} type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className={cn('relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed', checked ? 'bg-primary' : 'bg-input')}>
        <span className={cn('absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-4' : 'translate-x-0.5')} />
      </button>
    </div>
  );
}

/** Each person's own channel and reminder preferences. Changes save immediately. */
export function NotificationPrefsCard() {
  const { data: p, isLoading } = usePrefs();
  const { savePrefs } = useNotificationMutations();
  const save = (v: Parameters<typeof savePrefs.mutate>[0], msg = 'Preferences saved') =>
    savePrefs.mutate(v, { onSuccess: () => toast.success(msg), onError: (e) => toast.error(errorMessage(e)) });
  return (
    <Card>
      <CardHeader><CardTitle>Notifications</CardTitle><CardDescription>Choose how OfficeFlow tells you about your tasks.</CardDescription></CardHeader>
      <CardContent className="divide-y">
        {isLoading || !p ? <Skeleton className="h-40" /> : (
          <>
            <Toggle id="pref-inapp" label="In-app notifications" hint="The bell at the top of the page." checked={p.in_app} onChange={(v) => save({ inApp: v })} />
            <Toggle id="pref-email" label="Email" disabled={!p.available.email} checked={p.email && p.available.email} onChange={(v) => save({ email: v })}
              hint={p.available.email ? 'New tasks, reassignments, blockers, completions, reminders and overdue alerts.' : 'Email isn\'t switched on for your organization yet.'} />
            <Toggle id="pref-wa" label="WhatsApp" disabled={!p.available.whatsapp} checked={p.whatsapp && p.whatsapp_opt_in} onChange={(v) => save({ whatsapp: v }, v ? 'WhatsApp turned on — thanks for opting in' : 'WhatsApp turned off')}
              hint={p.available.whatsapp ? <>Turning this on is your consent to receive task messages on {p.whatsapp_number}. Turn it off any time.</> : !p.whatsapp_number ? 'Add a WhatsApp number to your profile to use this.' : 'WhatsApp isn\'t switched on for your organization.'} />
            <Toggle id="pref-due" label="Deadline reminders" hint={`A reminder ${p.deadline_reminder_hours} hours before a task is due.`} checked={p.deadline_reminders} onChange={(v) => save({ deadlineReminders: v })} />
            <Toggle id="pref-progress" label="Progress updates from my team" hint="Get notified each time someone updates progress on a task you assigned." checked={p.progress_updates} onChange={(v) => save({ progressUpdates: v })} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Organization-wide switches (admin). Channels only work when the server has credentials for them. */
export function OrgSettingsCard() {
  const { data: o, isLoading } = useOrgSettings(true);
  const { saveOrg } = useNotificationMutations();
  const [name, setName] = useState('');
  const [hours, setHours] = useState('24');
  const [mb, setMb] = useState('10');
  const [radius, setRadius] = useState('10');
  useEffect(() => { if (o) { setName(o.name); setHours(String(o.deadline_reminder_hours)); setMb(String(o.max_upload_mb)); setRadius(String(o.attendance_radius_m ?? 10)); } }, [o]);
  const save = (v: Parameters<typeof saveOrg.mutate>[0]) => saveOrg.mutate(v, { onSuccess: () => toast.success('Organization settings saved'), onError: (e) => toast.error(errorMessage(e)) });
  if (isLoading || !o) return <Skeleton className="h-64" />;
  return (
    <Card>
      <CardHeader><CardTitle>Organization</CardTitle><CardDescription>Applies to everyone in {o.name}.</CardDescription></CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5 sm:col-span-3"><Label htmlFor="org-name">Organization name</Label>
            <div className="flex max-w-md gap-2"><Input id="org-name" value={name} onChange={(e) => setName(e.target.value)} /><Button variant="outline" disabled={name.trim() === o.name || name.trim().length < 2} onClick={() => save({ name: name.trim() })}>Save</Button></div></div>
          <div className="space-y-1.5"><Label htmlFor="org-hours">Reminder before deadline</Label>
            <div className="flex items-center gap-2"><Input id="org-hours" type="number" min={1} max={168} value={hours} onChange={(e) => setHours(e.target.value)} className="w-24" /><span className="text-sm text-muted-foreground">hours</span>
              <Button variant="outline" size="sm" disabled={Number(hours) === o.deadline_reminder_hours || !(Number(hours) >= 1 && Number(hours) <= 168)} onClick={() => save({ deadlineReminderHours: Number(hours) })}>Save</Button></div></div>
          <div className="space-y-1.5"><Label htmlFor="org-mb">Max attachment size</Label>
            <div className="flex items-center gap-2"><Input id="org-mb" type="number" min={1} max={50} value={mb} onChange={(e) => setMb(e.target.value)} className="w-24" /><span className="text-sm text-muted-foreground">MB</span>
              <Button variant="outline" size="sm" disabled={Number(mb) === o.max_upload_mb || !(Number(mb) >= 1 && Number(mb) <= 50)} onClick={() => save({ maxUploadMb: Number(mb) })}>Save</Button></div></div>
          <div className="space-y-1.5"><Label htmlFor="org-radius">Attendance range</Label>
            <div className="flex items-center gap-2"><Input id="org-radius" type="number" min={10} max={1000} value={radius} onChange={(e) => setRadius(e.target.value)} className="w-24" /><span className="text-sm text-muted-foreground">metres</span>
              <Button variant="outline" size="sm" disabled={Number(radius) === o.attendance_radius_m || !(Number(radius) >= 10 && Number(radius) <= 1000)} onClick={() => save({ attendanceRadiusM: Number(radius) })}>Save</Button></div>
            <p className="text-xs text-muted-foreground">How far someone can move from where they punched in before their lead and admins are alerted. Applies from the next punch-in.</p></div>
        </div>
        <div className="divide-y border-t">
          <Toggle id="org-email" label="Email notifications" checked={o.email_enabled} onChange={(v) => save({ emailEnabled: v })}
            hint={<>Server: {o.configured.email ? <Badge tone="success">configured</Badge> : <Badge>not configured — add SMTP settings to the backend .env</Badge>}</>} />
          <Toggle id="org-wa" label="WhatsApp notifications" checked={o.whatsapp_enabled} onChange={(v) => save({ whatsappEnabled: v })}
            hint={<>Optional and paid per message by Meta. People must opt in from their own settings. Server: {o.configured.whatsapp ? <Badge tone="success">configured</Badge> : <Badge>not configured</Badge>}</>} />
        </div>
      </CardContent>
    </Card>
  );
}
