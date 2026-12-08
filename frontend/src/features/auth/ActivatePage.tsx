import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { LinkIcon, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState, Skeleton } from '@/components/ui/feedback';
import { FieldError, Input, Label } from '@/components/ui/input';
import { ApiError, errorMessage, post } from '@/lib/api';
import { AuthLayout } from './AuthLayout';
import { useAuth } from './AuthProvider';
import { withConfirm } from './passwordRules';

const schema = withConfirm({});
type Values = z.infer<typeof schema>;
interface Invite { email: string; fullName: string | null; organizationName: string }

export default function ActivatePage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [invite, setInvite] = useState<Invite | null>(null);
  const [error, setError] = useState<string | null>(token ? null : 'This page needs the link from your invitation email.');
  const [offline, setOffline] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { establish } = useAuth();
  const navigate = useNavigate();
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) });

  useEffect(() => {
    if (!token) return;
    setOffline(false);
    post<Invite>('/auth/invitations/inspect', { token })
      .then(setInvite)
      .catch((e) => (e instanceof ApiError && e.code === 'NETWORK' ? setOffline(true) : setError(errorMessage(e))));
  }, [token, attempt]);

  const onSubmit = async (v: Values) => {
    try {
      const { accessToken } = await post<{ accessToken: string }>('/auth/invitations/accept', { token, password: v.password });
      await establish(accessToken);
      toast.success('Your account is active. Welcome to OfficeFlow!');
      navigate('/', { replace: true });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  if (offline)
    return (
      <AuthLayout title="Activate your account">
        <EmptyState icon={WifiOff} title="Can't reach the server" description="Your link is fine — the server didn't respond. If it was asleep it can take up to a minute to wake." action={<Button onClick={() => setAttempt((a) => a + 1)}>Try again</Button>} />
      </AuthLayout>
    );

  if (error)
    return (
      <AuthLayout title="Activate your account">
        <EmptyState icon={LinkIcon} title="Link not valid" description={error} action={<Button asChild variant="outline"><Link to="/login">Go to sign in</Link></Button>} />
      </AuthLayout>
    );

  return (
    <AuthLayout
      title="Activate your account"
      subtitle={invite ? <>Hi {invite.fullName ?? invite.email}, set a password to join <b>{invite.organizationName}</b>.</> : <Skeleton className="h-4 w-56" />}
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" value={invite?.email ?? ''} readOnly disabled autoComplete="username" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">New password</Label>
          <Input id="password" type="password" autoComplete="new-password" aria-invalid={!!errors.password} {...register('password')} />
          <p className="text-xs text-muted-foreground">At least 10 characters, with a letter and a number.</p>
          <FieldError message={errors.password?.message} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirm">Confirm password</Label>
          <Input id="confirm" type="password" autoComplete="new-password" aria-invalid={!!errors.confirm} {...register('confirm')} />
          <FieldError message={errors.confirm?.message} />
        </div>
        <Button type="submit" className="w-full" loading={isSubmitting} disabled={!invite}>Activate account</Button>
      </form>
    </AuthLayout>
  );
}
