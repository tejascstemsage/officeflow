import { Link } from 'react-router-dom';
import { MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useMessageUnread } from './api';

/** Header shortcut to Messages with an unread badge (updates live). */
export function MessagesButton() {
  const { data } = useMessageUnread();
  const unread = data?.unread ?? 0;
  return (
    <Button asChild variant="ghost" size="icon" className="relative">
      <Link to="/messages" aria-label={unread ? `Messages, ${unread} unread` : 'Messages'} title="Messages">
        <MessageSquare />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">{unread > 99 ? '99+' : unread}</span>}
      </Link>
    </Button>
  );
}
