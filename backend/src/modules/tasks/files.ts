/** Attachment validation: extension allow-list AND file signature must agree (spec §6). */
export const ALLOWED: Record<string, { mime: string; kind: 'pdf' | 'ole' | 'zip' | 'text' | 'png' | 'jpg' | 'gif' | 'webp' }> = {
  pdf: { mime: 'application/pdf', kind: 'pdf' },
  doc: { mime: 'application/msword', kind: 'ole' },
  xls: { mime: 'application/vnd.ms-excel', kind: 'ole' },
  ppt: { mime: 'application/vnd.ms-powerpoint', kind: 'ole' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'zip' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'zip' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'zip' },
  txt: { mime: 'text/plain', kind: 'text' },
  csv: { mime: 'text/csv', kind: 'text' },
  png: { mime: 'image/png', kind: 'png' },
  jpg: { mime: 'image/jpeg', kind: 'jpg' },
  jpeg: { mime: 'image/jpeg', kind: 'jpg' },
  gif: { mime: 'image/gif', kind: 'gif' },
  webp: { mime: 'image/webp', kind: 'webp' },
};

const starts = (b: Buffer, sig: number[]) => b.length >= sig.length && sig.every((x, i) => b[i] === x);

function matches(kind: string, b: Buffer): boolean {
  switch (kind) {
    case 'pdf': return b.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'ole': return starts(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case 'zip': return starts(b, [0x50, 0x4b, 0x03, 0x04]);
    case 'png': return starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'jpg': return starts(b, [0xff, 0xd8, 0xff]);
    case 'gif': return b.subarray(0, 4).toString('latin1') === 'GIF8';
    case 'webp': return b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
    case 'text': return !b.subarray(0, 8192).includes(0); // no NUL bytes → plain text
    default: return false;
  }
}

export function validateFile(name: string, buf: Buffer): { ok: true; ext: string; mime: string } | { ok: false; reason: string } {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const rule = ALLOWED[ext];
  if (!rule) return { ok: false, reason: `"${name}": this file type isn't allowed` };
  if (buf.length === 0) return { ok: false, reason: `"${name}" is empty` };
  if (!matches(rule.kind, buf)) return { ok: false, reason: `"${name}" doesn't look like a real .${ext} file` };
  return { ok: true, ext, mime: rule.mime };
}

/** Safe storage name: keeps it readable, strips path tricks and odd characters. */
export const safeName = (name: string) =>
  name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '_').replace(/^\.+/, '').slice(-120) || 'file';
