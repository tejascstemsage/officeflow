import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Download, ExternalLink, Eye, FileText, Link2, MoreHorizontal, Pencil, Plus, RefreshCw, SearchX, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ProgressBar, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { Menu } from '@/components/ui/menu';
import { useAuth } from '@/features/auth/AuthProvider';
import { errorMessage } from '@/lib/api';
import { ALLOWED_EXT, attachmentUrl, isDriveUrl, ref, useTask, useTaskMutations, type Attachment, type TaskDetail } from './api';
import { AssigneePanel } from './AssigneePanel';
import { Deadline, fmtBytes, fmtDate, fmtEffort, PriorityBadge, StatusBadge } from './bits';
import { EditTaskDialog, ReassignDialog } from './TaskDialogs';
import { Timeline } from './Timeline';
import { ReadOnlyBanner } from '@/features/inspection/ReadOnlyBanner';

const PREVIEWABLE = ['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain'];

/** `inspect` = the admin's Team Inspection view: everything visible, nothing changeable (spec §13). */
export default function TaskDetailPage({ inspect = false }: { inspect?: boolean }) {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data: t, isLoading, isError } = useTask(id);
  const m = useTaskMutations();
  const [dialog, setDialog] = useState<'edit' | 'reassign' | 'delete' | null>(null);
  const readSent = useRef(false);

  const mine = inspect ? undefined : t?.assignments.find((a) => a.id === t.my_assignment_id);
  // Opening the task records "read" for the assignee (spec §8 acknowledgement).
  useEffect(() => {
    if (mine && mine.ack === 'UNREAD' && !readSent.current) { readSent.current = true; m.act.mutate({ assignmentId: mine.id, action: 'read' }); }
  }, [mine, m.act]);

  if (isLoading) return <div className="mx-auto max-w-6xl space-y-4"><Skeleton className="h-8 w-72" /><div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-72 lg:col-span-2" /><Skeleton className="h-72" /></div></div>;
  if (isError || !t)
    return <div className="mx-auto max-w-lg pt-10"><EmptyState icon={SearchX} title="Task not found" description="It may have been deleted, or it belongs to another team." action={<Button variant="outline" onClick={() => navigate(-1)}>Go back</Button>} /></div>;

  const remove = async () => {
    try { await m.remove.mutateAsync(t.id); toast.success('Task deleted'); navigate(user?.role === 'SUPER_ADMIN' ? '/tasks' : '/my-tasks?tab=assigned'); }
    catch (e) { toast.error(errorMessage(e)); }
  };
  const readOnlyAdmin = !inspect && user?.role === 'SUPER_ADMIN' && !t.can_manage;
  const view: TaskDetail = inspect ? { ...t, can_manage: false } : t;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {inspect && <ReadOnlyBanner />}
      <button onClick={() => navigate(-1)} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Back</button>

      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span className="font-mono">{ref(t.task_number)}</span><PriorityBadge p={t.priority} /><StatusBadge s={t.status} />
            {t.category && <span>· {t.category}</span>}{t.task_type && <span>· {t.task_type}</span>}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
          <p className="text-sm text-muted-foreground">Assigned by <b className="text-foreground">{t.creator_name}</b> on {fmtDate(t.created_at, true)}</p>
        </div>
        {view.can_manage && (
          <Menu trigger={<Button variant="outline"><MoreHorizontal /> Manage</Button>} items={[
            { label: 'Edit details', icon: Pencil, onSelect: () => setDialog('edit') },
            { label: 'Reassign', icon: RefreshCw, onSelect: () => setDialog('reassign'), hidden: t.assignments.length === 0 },
            { label: 'Delete task', icon: Trash2, onSelect: () => setDialog('delete'), danger: true },
          ]} />
        )}
      </div>
      {readOnlyAdmin && <div className="rounded-md border border-primary/30 bg-accent px-4 py-2 text-sm text-accent-foreground">This task was created by {t.creator_name}. You can view it, but only its creator can change it.</div>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {mine && <AssigneePanel a={mine} />}
          <Card>
            <CardHeader><CardTitle>Details</CardTitle></CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div className="grid gap-4 sm:grid-cols-3">
                <div><p className="text-xs text-muted-foreground">Start</p><p className="font-medium">{fmtDate(t.start_at, t.start_time_set)}</p></div>
                <div><p className="text-xs text-muted-foreground">Deadline</p><Deadline at={t.deadline_at} timeSet={t.deadline_time_set} done={t.status === 'COMPLETED'} overdue={t.is_overdue} className="font-medium" /></div>
                <div><p className="text-xs text-muted-foreground">Estimated effort</p><p className="font-medium">{fmtEffort(t.estimated_minutes) ?? 'Not set'}</p></div>
              </div>
              <div><p className="mb-1 text-xs text-muted-foreground">Description</p>{t.description ? <p className="whitespace-pre-wrap leading-relaxed">{t.description}</p> : <p className="text-muted-foreground">No description.</p>}</div>
              {t.instructions && <div className="rounded-md bg-muted p-3"><p className="mb-1 text-xs text-muted-foreground">Additional instructions</p><p className="whitespace-pre-wrap">{t.instructions}</p></div>}
            </CardContent>
          </Card>
          <Attachments task={view} />
          <Card>
            <CardHeader><CardTitle>Activity</CardTitle></CardHeader>
            <CardContent><Timeline items={t.activity} /></CardContent>
          </Card>
        </div>

        <Card className="h-fit">
          <CardHeader><CardTitle>Assigned to ({t.assignments.length})</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {t.assignments.map((a) => (
              <div key={a.id} className="space-y-1.5 rounded-md border p-3">
                <div className="flex items-center justify-between gap-2">
                  <Link to={inspect ? (a.role === 'EMPLOYEE' ? `/inspection/${a.assignee_id}` : `/inspection/${a.manager_id}?tab=team&member=${a.assignee_id}`) : user?.role === 'SUPER_ADMIN' ? `/employees/${a.assignee_id}` : user?.id === a.assignee_id ? '/profile' : `/team/${a.assignee_id}`} className="truncate text-sm font-medium hover:underline">{a.name}</Link>
                  <StatusBadge s={a.status} />
                </div>
                <ProgressBar value={a.progress} />
                <p className="text-xs text-muted-foreground">
                  {a.progress}% · {a.ack === 'UNREAD' ? 'Not opened yet' : a.ack === 'READ' ? 'Seen' : 'Accepted'}
                  {a.completed_at && ` · done ${fmtDate(a.completed_at, true)}${a.completed_late ? ' (late)' : ''}`}
                  {a.is_overdue && <span className="text-danger-ink"> · overdue</span>}
                </p>
                {a.status === 'BLOCKED' && <p className="rounded bg-danger/10 p-2 text-xs text-danger-ink">Blocked: {a.block_reason}</p>}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {dialog === 'edit' && <EditTaskDialog task={t} onClose={() => setDialog(null)} />}
      {dialog === 'reassign' && <ReassignDialog task={t} onClose={() => setDialog(null)} />}
      <ConfirmDialog open={dialog === 'delete'} onOpenChange={(o) => !o && setDialog(null)} danger loading={m.remove.isPending} onConfirm={remove}
        title={`Delete ${ref(t.task_number)}?`} confirmLabel="Delete task"
        description="Assignees will be told it was cancelled. The record is kept for history and reports, but nobody will see it in their lists." />
    </div>
  );
}

function Attachments({ task }: { task: TaskDetail }) {
  const m = useTaskMutations();
  const fileRef = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState('');
  const [removing, setRemoving] = useState<Attachment | null>(null);
  const files = task.attachments.filter((a) => a.kind === 'FILE');
  const links = task.attachments.filter((a) => a.kind === 'DRIVE_LINK');

  const open = async (a: Attachment, download: boolean) => {
    // Open the tab synchronously (popup blockers), then point it at the short-lived signed URL.
    const w = download ? null : window.open('about:blank', '_blank');
    try {
      const url = await attachmentUrl(task.id, a.id, download);
      if (w) w.location.href = url; else window.location.href = url;
    } catch (e) { w?.close(); toast.error(errorMessage(e)); }
  };
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    try { await m.upload.mutateAsync({ id: task.id, files: Array.from(list) }); toast.success('Files uploaded'); }
    catch (e) { toast.error(errorMessage(e)); }
    finally { if (fileRef.current) fileRef.current.value = ''; }
  };
  const addLink = async () => {
    if (!isDriveUrl(link)) return toast.error('Paste a full Google Drive or Google Docs link');
    try { await m.addLink.mutateAsync({ id: task.id, url: link.trim() }); setLink(''); toast.success('Link added'); }
    catch (e) { toast.error(errorMessage(e)); }
  };

  if (!task.can_manage && task.attachments.length === 0) return null;
  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>Attachments</CardTitle>
        {task.can_manage && (
          <>
            <input ref={fileRef} type="file" multiple hidden accept={ALLOWED_EXT.map((e) => `.${e}`).join(',')} onChange={(e) => upload(e.target.files)} />
            <Button size="sm" variant="outline" loading={m.upload.isPending} onClick={() => fileRef.current?.click()}><Upload /> Add files</Button>
          </>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {task.attachments.length === 0 && <p className="text-sm text-muted-foreground">No attachments yet.</p>}
        {files.length > 0 && (
          <ul className="divide-y rounded-md border text-sm">
            {files.map((a) => (
              <li key={a.id} className="flex items-center gap-2 px-3 py-2">
                <FileText className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{a.file_name}</span>
                <span className="hidden text-xs text-muted-foreground sm:inline">{fmtBytes(a.size_bytes)}</span>
                {a.mime_type && PREVIEWABLE.includes(a.mime_type) && <Button size="icon" variant="ghost" aria-label={`Preview ${a.file_name}`} onClick={() => open(a, false)}><Eye /></Button>}
                <Button size="icon" variant="ghost" aria-label={`Download ${a.file_name}`} onClick={() => open(a, true)}><Download /></Button>
                {task.can_manage && <Button size="icon" variant="ghost" aria-label={`Remove ${a.file_name}`} onClick={() => setRemoving(a)}><Trash2 /></Button>}
              </li>
            ))}
          </ul>
        )}
        {links.length > 0 && (
          <ul className="divide-y rounded-md border text-sm">
            {links.map((a) => (
              <li key={a.id} className="flex items-center gap-2 px-3 py-2">
                <Link2 className="size-4 shrink-0 text-muted-foreground" />
                <a href={a.url!} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-primary hover:underline">{a.url}</a>
                <ExternalLink className="size-3.5 text-muted-foreground" />
                {task.can_manage && <Button size="icon" variant="ghost" aria-label="Remove link" onClick={() => setRemoving(a)}><Trash2 /></Button>}
              </li>
            ))}
          </ul>
        )}
        {links.length > 0 && <p className="text-xs text-muted-foreground">Google Drive links open in Google Drive; you may need to request access from the file owner.</p>}
        {task.can_manage && (
          <div className="flex gap-2">
            <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Add a Google Drive link" aria-label="Google Drive link" onKeyDown={(e) => { if (e.key === 'Enter') addLink(); }} />
            <Button variant="outline" onClick={addLink} loading={m.addLink.isPending}><Plus /> Add</Button>
          </div>
        )}
      </CardContent>
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} danger loading={m.removeAttachment.isPending}
        title="Remove this attachment?" description={removing?.file_name ?? removing?.url ?? ''} confirmLabel="Remove"
        onConfirm={async () => { try { await m.removeAttachment.mutateAsync({ id: task.id, attachmentId: removing!.id }); setRemoving(null); toast.success('Removed'); } catch (e) { toast.error(errorMessage(e)); } }} />
    </Card>
  );
}
