import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

/** Shown only when email isn't configured/failed, so the link can be shared securely by hand. */
export function LinkDialog({ link, onClose }: { link: { url: string; kind: 'invite' | 'reset'; name: string } | null; onClose: () => void }) {
  if (!link) return null;
  const copy = () => navigator.clipboard.writeText(link.url).then(() => toast.success('Link copied'), () => toast.error('Copy failed — select the link and copy it manually'));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={link.kind === 'invite' ? 'Share the invitation link' : 'Share the reset link'}
      description={<>Email isn't set up on the server, so send this link to <b>{link.name}</b> yourself (e.g. on WhatsApp). It works once and expires in {link.kind === 'invite' ? '48 hours' : '1 hour'}.</>}
      footer={<><Button variant="outline" onClick={onClose}>Done</Button><Button onClick={copy}><Copy /> Copy link</Button></>}>
      <Input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} aria-label="Link" />
    </Dialog>
  );
}
