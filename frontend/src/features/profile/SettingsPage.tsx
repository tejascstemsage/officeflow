import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FieldError, Input, Label } from '@/components/ui/input';
import { useAuth } from '@/features/auth/AuthProvider';
import { withConfirm } from '@/features/auth/passwordRules';
import { useTheme } from '@/hooks/useTheme';
import { errorMessage, post, setAccessToken } from '@/lib/api';
import { cn } from '@/lib/utils';
import { NotificationPrefsCard, OrgSettingsCard } from '@/features/notifications/SettingsCards';

const schema = withConfirm({ currentPassword: z.string().min(1, 'Enter your current password') });
type Values = z.infer<typeof schema>;

export default function SettingsPage() {
  const { logout, user } = useAuth();
  const { theme, setTheme } = useTheme();
  const [confirmAll, setConfirmAll] = useState(false);
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) });

  const onChange = async (v: Values) => {
    try {
      const { accessToken } = await post<{ accessToken: string }>('/auth/password/change', { currentPassword: v.currentPassword, newPassword: v.password });
      setAccessToken(accessToken);
      reset();
      toast.success('Password changed. Other devices have been signed out.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const signOutEverywhere = async () => {
    try {
      await post('/auth/logout-all');
      await logout();
      toast.success('Signed out on all devices.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

      <Card>
        <CardHeader><CardTitle>Appearance</CardTitle><CardDescription>Choose how OfficeFlow looks on this device.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {([['light', 'Light', Sun], ['dark', 'Dark', Moon], ['system', 'System', Monitor]] as const).map(([v, l, Icon]) => (
            <button key={v} onClick={() => setTheme(v)} className={cn('flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted', theme === v && 'border-primary bg-accent text-accent-foreground')}>
              <Icon className="size-4" /> {l}
            </button>
          ))}
        </CardContent>
      </Card>

      {user?.role === 'SUPER_ADMIN' && <OrgSettingsCard />}
      <NotificationPrefsCard />

      <Card>
        <CardHeader><CardTitle>Change password</CardTitle><CardDescription>You'll stay signed in here; other devices will be signed out.</CardDescription></CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onChange)} className="grid max-w-sm gap-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="currentPassword">Current password</Label>
              <Input id="currentPassword" type="password" autoComplete="current-password" aria-invalid={!!errors.currentPassword} {...register('currentPassword')} />
              <FieldError message={errors.currentPassword?.message} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">New password</Label>
              <Input id="password" type="password" autoComplete="new-password" aria-invalid={!!errors.password} {...register('password')} />
              <FieldError message={errors.password?.message} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm">Confirm new password</Label>
              <Input id="confirm" type="password" autoComplete="new-password" aria-invalid={!!errors.confirm} {...register('confirm')} />
              <FieldError message={errors.confirm?.message} />
            </div>
            <Button type="submit" loading={isSubmitting} className="w-fit">Update password</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Sessions</CardTitle><CardDescription>Lost a device or used a shared computer? Sign out everywhere.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2">
          {confirmAll ? (
            <>
              <span className="text-sm">Sign out on every device, including this one?</span>
              <Button variant="danger" size="sm" onClick={signOutEverywhere}>Yes, sign out everywhere</Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmAll(false)}>Cancel</Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setConfirmAll(true)}>Sign out of all devices</Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
