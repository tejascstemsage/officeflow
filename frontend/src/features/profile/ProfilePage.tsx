import { useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { Camera } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/features/auth/AuthProvider';
import { roleLabel } from './roleLabel';

export default function ProfilePage() {
  const { user } = useAuth();
  const [avatar, setAvatar] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (user) api<{ url: string }>(`/users/${user.id}/avatar`).then((r) => setAvatar(r.url)).catch(() => undefined);
  }, [user]);
  if (!user) return null;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return toast.error('Image must be 2 MB or smaller');
    const fd = new FormData();
    fd.append('file', file);
    setUploading(true);
    try {
      const r = await api<{ url: string }>(`/users/${user.id}/avatar`, { method: 'POST', body: fd });
      setAvatar(r.url);
      toast.success('Profile picture updated');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const fields: [string, string | null | undefined][] = [
    ['Full name', user.full_name], ['Employee ID', user.employee_code], ['Designation', user.designation],
    ['Role', roleLabel(user.role)], ['Reports to', user.manager_name],
    ['Email', user.email], ['WhatsApp', user.whatsapp_number], ['Phone', user.phone],
    ['Employment type', user.employment_type?.replace('_', ' ').toLowerCase()],
    ['Joining date', user.joining_date ? format(new Date(user.joining_date), 'd MMM yyyy') : null],
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">My Profile</h1>
      <div className="flex items-center gap-4">
        <Avatar name={user.full_name} url={avatar} className="size-16 text-lg" />
        <div>
          <p className="font-semibold">{user.full_name}</p>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
          <Button variant="outline" size="sm" className="mt-1" loading={uploading} onClick={() => fileRef.current?.click()}><Camera /> Change photo</Button>
        </div>
      </div>
      <Card>
        <CardHeader><CardTitle>Details</CardTitle></CardHeader>
        <CardContent>
          <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {fields.map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="text-sm font-medium">{v || <span className="font-normal text-muted-foreground">Not set</span>}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-xs text-muted-foreground">To change these details, contact {user.role === 'SUB_USER' ? 'your team leader' : 'your administrator'}.</p>
        </CardContent>
      </Card>
    </div>
  );
}
