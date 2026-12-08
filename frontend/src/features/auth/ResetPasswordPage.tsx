import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { LinkIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { FieldError, Input, Label } from '@/components/ui/input';
import { errorMessage, post } from '@/lib/api';
import { AuthLayout } from './AuthLayout';
import { withConfirm } from './passwordRules';

const schema = withConfirm({});
type Values = z.infer<typeof schema>;

export default function ResetPasswordPage() {
  const token = useSearchParams()[0].get('token') ?? '';
  const navigate = useNavigate();
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) });

  const onSubmit = async (v: Values) => {
    try {
      await post('/auth/password/reset', { token, password: v.password });
      toast.success('Password updated. Please sign in with your new password.');
      navigate('/login', { replace: true });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  if (!token)
    return (
      <AuthLayout title="Reset password">
        <EmptyState icon={LinkIcon} title="Link missing" description="Open the reset link from your email, or request a new one." action={<Button asChild><Link to="/forgot-password">Request a new link</Link></Button>} />
      </AuthLayout>
    );

  return (
    <AuthLayout title="Choose a new password" subtitle="This will sign you out on all other devices.">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="password">New password</Label>
          <Input id="password" type="password" autoComplete="new-password" autoFocus aria-invalid={!!errors.password} {...register('password')} />
          <p className="text-xs text-muted-foreground">At least 10 characters, with a letter and a number.</p>
          <FieldError message={errors.password?.message} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirm">Confirm password</Label>
          <Input id="confirm" type="password" autoComplete="new-password" aria-invalid={!!errors.confirm} {...register('confirm')} />
          <FieldError message={errors.confirm?.message} />
        </div>
        <Button type="submit" className="w-full" loading={isSubmitting}>Update password</Button>
      </form>
    </AuthLayout>
  );
}
