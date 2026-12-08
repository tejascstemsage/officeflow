import { Eye } from 'lucide-react';
export const ReadOnlyBanner = ({ who }: { who?: string }) => (
  <div role="status" className="flex items-center gap-2 rounded-md border border-primary/40 bg-accent px-4 py-2.5 text-sm font-medium text-accent-foreground">
    <Eye className="size-4" /> READ-ONLY INSPECTION MODE{who && <span className="font-normal">— viewing {who}'s area. Nothing here can be changed.</span>}
  </div>
);
