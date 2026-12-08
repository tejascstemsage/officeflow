import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Ban, CheckCircle2, PlayCircle, ThumbsUp, Unlock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ProgressBar } from '@/components/ui/feedback';
import { errorMessage } from '@/lib/api';
import { useTaskMutations, type Assignment } from './api';
import { StatusBadge } from './bits';
import { BlockDialog } from './TaskDialogs';

/** The assignee's own controls: accept, start, progress, block/unblock, complete. Only rendered for the assignee. */
export function AssigneePanel({ a }: { a: Assignment }) {
  const { act } = useTaskMutations();
  const [value, setValue] = useState(a.progress);
  const [blocking, setBlocking] = useState(false);
  const [confirmDone, setConfirmDone] = useState(false);
  useEffect(() => setValue(a.progress), [a.progress]);

  const run = async (action: Parameters<typeof act.mutateAsync>[0]['action'], body?: object, msg?: string) => {
    try { await act.mutateAsync({ assignmentId: a.id, action, body }); if (msg) toast.success(msg); return true; }
    catch (e) { toast.error(errorMessage(e)); return false; }
  };
  const done = a.status === 'COMPLETED';

  return (
    <Card className="border-primary/40">
      <CardHeader className="flex-row items-center justify-between"><CardTitle>Your progress</CardTitle><StatusBadge s={a.status} /></CardHeader>
      <CardContent className="space-y-4">
        {a.status === 'BLOCKED' && <div className="rounded-md bg-danger/10 p-3 text-sm text-danger-ink"><b>Blocked:</b> {a.block_reason}</div>}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-sm"><span className="text-muted-foreground">Progress</span><span className="font-semibold tabular-nums">{value}%</span></div>
          <ProgressBar value={value} className="h-2" />
          {!done && a.status !== 'BLOCKED' && a.status !== 'PENDING' && (
            <div className="flex items-center gap-3 pt-1">
              <input type="range" min={1} max={99} step={1} value={Math.min(value, 99)} onChange={(e) => setValue(Number(e.target.value))} className="flex-1 accent-[hsl(var(--primary))]" aria-label="Progress percentage" />
              <Button size="sm" variant="outline" disabled={value === a.progress || act.isPending} onClick={() => run('progress', { progress: value }, `Progress saved: ${value}%`)}>Save</Button>
            </div>
          )}
        </div>
        {!done && (
          <div className="flex flex-wrap gap-2">
            {a.ack !== 'ACCEPTED' && a.status === 'PENDING' && <Button variant="outline" onClick={() => run('accept', undefined, 'Task accepted')}><ThumbsUp /> Accept</Button>}
            {a.status === 'PENDING' && <Button onClick={() => run('start', undefined, 'Task started')}><PlayCircle /> Start task</Button>}
            {a.status === 'BLOCKED'
              ? <Button onClick={() => run('unblock', undefined, 'Task unblocked')}><Unlock /> Unblock</Button>
              : <Button variant="outline" onClick={() => setBlocking(true)}><Ban /> I'm blocked</Button>}
            {a.status !== 'BLOCKED' && <Button variant="secondary" onClick={() => setConfirmDone(true)}><CheckCircle2 /> Mark completed</Button>}
          </div>
        )}
        {done && <p className="flex items-center gap-2 text-sm text-success-ink"><CheckCircle2 className="size-4" /> You completed this task{a.completed_late ? ' (after the deadline)' : ''}.</p>}
      </CardContent>
      {blocking && <BlockDialog loading={act.isPending} onClose={() => setBlocking(false)} onSubmit={async (reason) => { if (await run('block', { reason }, 'Marked as blocked — your manager has been told')) setBlocking(false); }} />}
      <ConfirmDialog open={confirmDone} onOpenChange={setConfirmDone} title="Mark this task as completed?" description="Progress will be set to 100% and the task creator will be notified." confirmLabel="Mark completed"
        loading={act.isPending} onConfirm={async () => { if (await run('complete', undefined, 'Task completed')) setConfirmDone(false); }} />
    </Card>
  );
}
