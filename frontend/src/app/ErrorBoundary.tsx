import { Component, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/feedback';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto max-w-lg p-10">
        <EmptyState icon={AlertTriangle} title="Something went wrong" description="An unexpected error occurred. Reloading usually fixes it." action={<Button onClick={() => location.reload()}>Reload</Button>} />
      </div>
    );
  }
}
