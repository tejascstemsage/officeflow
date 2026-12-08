import { Link } from 'react-router-dom';
import { Compass, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';

const Wrap = ({ children }: { children: React.ReactNode }) => <div className="mx-auto flex min-h-[70vh] max-w-lg items-center p-6"><div className="w-full">{children}</div></div>;

export const NotFoundPage = () => (
  <Wrap><EmptyState icon={Compass} title="Page not found" description="The page you're looking for doesn't exist or was moved." action={<Button asChild><Link to="/">Go to dashboard</Link></Button>} /></Wrap>
);
export const UnauthorizedPage = () => (
  <Wrap><EmptyState icon={ShieldAlert} title="You don't have access" description="Your role doesn't include this page. Contact your administrator if you think this is a mistake." action={<Button asChild variant="outline"><Link to="/">Back to dashboard</Link></Button>} /></Wrap>
);
