import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';
import { FieldError, Input, Label } from '@/components/ui/input';
import { errorMessage, post } from '@/lib/api';
import { AuthLayout } from './AuthLayout';

const schema = z.object({ email: z.string().trim().email('Enter a valid email') });

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  const onSubmit = async (v: z.infer<typeof schema>) => {
    try {
      await post('/auth/password/forgot', v);
      setSent(true);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <AuthLayout title="Forgot your password?" subtitle={sent ? undefined : "Enter your email and we'll send you a reset link."}>
      {sent ? (
        <EmptyState icon={MailCheck} title="Check your inbox" description="If an active account uses that email, a reset link is on its way. It expires in 1 hour. Check spam if you don't see it." action={<Button asChild variant="outline"><Link to="/login">Back to sign in</Link></Button>} />
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" autoComplete="username" autoFocus aria-invalid={!!errors.email} {...register('email')} />
            <FieldError message={errors.email?.message} />
          </div>
          <Button type="submit" className="w-full" loading={isSubmitting}>Send reset link</Button>
          <p className="text-center text-sm"><Link to="/login" className="font-medium text-primary hover:underline">Back to sign in</Link></p>
        </form>
      )}
    </AuthLayout>
  );
}
