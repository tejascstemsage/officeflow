import { useRef, useState } from 'react';
import { FileText, Link2, Paperclip, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ALLOWED_EXT, isDriveUrl, MAX_FILE_MB } from './api';
import { fmtBytes } from './bits';

/** Collects files and Google Drive links before a task is created, validating them like the server does. */
export function AttachmentPicker({ files, setFiles, links, setLinks }: { files: File[]; setFiles: (f: File[]) => void; links: string[]; setLinks: (l: string[]) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState('');
  const [error, setError] = useState<string | null>(null);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const problems: string[] = [];
    const ok = Array.from(list).filter((f) => {
      const ext = f.name.toLowerCase().split('.').pop() ?? '';
      if (!ALLOWED_EXT.includes(ext)) { problems.push(`${f.name}: type not allowed`); return false; }
      if (f.size > MAX_FILE_MB * 1024 * 1024) { problems.push(`${f.name}: larger than ${MAX_FILE_MB} MB`); return false; }
      return true;
    });
    const merged = [...files, ...ok].slice(0, 10);
    if (files.length + ok.length > 10) problems.push('At most 10 files per upload');
    setFiles(merged);
    setError(problems.length ? problems.join(' · ') : null);
    if (ref.current) ref.current.value = '';
  };
  const addLink = () => {
    if (!isDriveUrl(link)) return setError('Paste a full Google Drive or Google Docs link (https://drive.google.com/… or https://docs.google.com/…)');
    if (!links.includes(link.trim())) setLinks([...links, link.trim()]);
    setLink(''); setError(null);
  };

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}
        className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-6 text-center"
      >
        <Paperclip className="size-5 text-muted-foreground" />
        <p className="text-sm">Drag files here, or <button type="button" onClick={() => ref.current?.click()} className="font-medium text-primary hover:underline">browse</button></p>
        <p className="text-xs text-muted-foreground">PDF, Word, Excel, PowerPoint, TXT, CSV or images · up to {MAX_FILE_MB} MB each · max 10</p>
        <input ref={ref} type="file" multiple hidden accept={ALLOWED_EXT.map((e) => `.${e}`).join(',')} onChange={(e) => addFiles(e.target.files)} />
      </div>
      {files.length > 0 && (
        <ul className="divide-y rounded-md border text-sm">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 px-3 py-2">
              <FileText className="size-4 text-muted-foreground" /><span className="flex-1 truncate">{f.name}</span>
              <span className="text-xs text-muted-foreground">{fmtBytes(f.size)}</span>
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X /></Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste a Google Drive link" aria-label="Google Drive link"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }} />
        <Button type="button" variant="outline" onClick={addLink}><Plus /> Add link</Button>
      </div>
      {links.length > 0 && (
        <ul className="divide-y rounded-md border text-sm">
          {links.map((l) => (
            <li key={l} className="flex items-center gap-2 px-3 py-2">
              <Link2 className="size-4 text-muted-foreground" /><span className="flex-1 truncate">{l}</span>
              <Button type="button" variant="ghost" size="icon" aria-label="Remove link" onClick={() => setLinks(links.filter((x) => x !== l))}><X /></Button>
            </li>
          ))}
        </ul>
      )}
      {links.length > 0 && <p className="text-xs text-muted-foreground">Make sure the assignee has access to these Drive files — links aren't shared automatically.</p>}
      {error && <p role="alert" className="text-xs text-danger-ink">{error}</p>}
    </div>
  );
}
