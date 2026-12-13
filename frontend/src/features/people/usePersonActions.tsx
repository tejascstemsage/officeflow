import { useState } from 'react';
import { toast } from 'sonner';
import { Ban, BadgeCheck, KeyRound, Mail, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/dialog';
import type { MenuItem } from '@/components/ui/menu';
import { errorMessage } from '@/lib/api';
import { convertible, usePersonMutations, type InviteResult, type Person } from './api';
import { ConvertDialog } from './ConvertDialog';
import { LinkDialog } from './LinkDialog';
import { PersonFormDialog, type FormMode } from './PersonFormDialog';

type Confirm = { kind: 'deactivate' | 'activate' | 'delete'; person: Person } | null;

/**
 * All per-person actions (edit, status, invites, delete) with their dialogs, shared by
 * the directory table and the profile page so behaviour is identical in both places.
 */
export function usePersonActions(scope: 'admin' | 'employee', onDeleted?: () => void) {
  const m = usePersonMutations();
  const [form, setForm] = useState<FormMode | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [link, setLink] = useState<{ url: string; kind: 'invite' | 'reset'; name: string } | null>(null);
  const [converting, setConverting] = useState<Person | null>(null);

  const showLink = (r: InviteResult, name: string) => {
    if (r.inviteUrl) setLink({ url: r.inviteUrl, kind: 'invite', name });
    else if (r.resetUrl) setLink({ url: r.resetUrl, kind: 'reset', name });
  };

  const run = async () => {
    if (!confirm) return;
    const { kind, person } = confirm;
    try {
      if (kind === 'deactivate') await m.deactivate.mutateAsync(person.id);
      if (kind === 'activate') await m.activate.mutateAsync(person.id);
      if (kind === 'delete') { await m.remove.mutateAsync(person.id); onDeleted?.(); }
      toast.success({ deactivate: `${person.full_name} deactivated`, activate: `${person.full_name} reactivated`, delete: `${person.full_name} deleted permanently` }[kind]);
      setConfirm(null);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const sendLink = async (p: Person, kind: 'invite' | 'reset') => {
    try {
      const r = kind === 'invite' ? await m.resendInvite.mutateAsync(p.id) : await m.sendReset.mutateAsync(p.id);
      if (r.emailSent) toast.success(kind === 'invite' ? `Invitation re-sent to ${p.email}` : `Reset link sent to ${p.email}`);
      else showLink(r, p.full_name);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const itemsFor = (p: Person): MenuItem[] => [
    { label: 'Edit details', icon: Pencil, onSelect: () => setForm({ scope, person: p }) },
    { label: 'Convert to employee', icon: BadgeCheck, onSelect: () => setConverting(p), hidden: scope !== 'admin' || !convertible(p.employment_type) || p.status === 'DEACTIVATED' },
    { label: 'Resend invitation', icon: Mail, onSelect: () => sendLink(p, 'invite'), hidden: p.status !== 'INVITED' },
    { label: 'Send password reset link', icon: KeyRound, onSelect: () => sendLink(p, 'reset'), hidden: p.status !== 'ACTIVE' },
    { label: 'Reactivate', icon: RotateCcw, onSelect: () => setConfirm({ kind: 'activate', person: p }), hidden: p.status !== 'DEACTIVATED' },
    { label: 'Deactivate', icon: Ban, onSelect: () => setConfirm({ kind: 'deactivate', person: p }), hidden: p.status === 'DEACTIVATED', danger: true },
    { label: 'Delete', icon: Trash2, onSelect: () => setConfirm({ kind: 'delete', person: p }), hidden: scope !== 'admin', danger: true },
  ];

  const busy = m.deactivate.isPending || m.activate.isPending || m.remove.isPending;
  const c = confirm;
  const dialogs = (
    <>
      {form && <PersonFormDialog open mode={form} onClose={() => setForm(null)} onInvite={showLink} />}
      <LinkDialog link={link} onClose={() => setLink(null)} />
      {converting && <ConvertDialog person={converting} onClose={() => setConverting(null)} />}
      {c && (
        <ConfirmDialog open onOpenChange={(o) => !o && setConfirm(null)} loading={busy} onConfirm={run}
          danger={c.kind !== 'activate'}
          title={{ deactivate: `Deactivate ${c.person.full_name}?`, activate: `Reactivate ${c.person.full_name}?`, delete: `Delete ${c.person.full_name}?` }[c.kind]}
          confirmLabel={{ deactivate: 'Deactivate', activate: 'Reactivate', delete: 'Delete' }[c.kind]}
          description={{
            deactivate: 'They will be signed out immediately and cannot sign in. Their tasks and history are kept, and you can reactivate them later.',
            activate: 'They will be able to sign in again.',
            delete: 'This permanently erases them from the database: their profile, sign-in, notifications, the tasks they created and their task assignments and performance history. Their email and employee ID can be used again. This cannot be undone. To keep their history, deactivate them instead.',
          }[c.kind]}
        />
      )}
    </>
  );

  return { itemsFor, openCreate: (defaultManagerId?: string) => setForm({ scope, defaultManagerId }), dialogs, showLink };
}
