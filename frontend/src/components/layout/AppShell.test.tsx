import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppShell } from './AppShell';

beforeAll(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
});

describe('AppShell navigation', () => {
  it('shows admin-only items to the Super Admin', () => {
    render(<MemoryRouter><AppShell role="SUPER_ADMIN" /></MemoryRouter>);
    expect(screen.getByText('Team Inspection')).toBeInTheDocument();
    expect(screen.getByText('Audit Logs')).toBeInTheDocument();
  });
  it('hides management items from sub-users', () => {
    render(<MemoryRouter><AppShell role="SUB_USER" /></MemoryRouter>);
    expect(screen.queryByText('Assign Task')).not.toBeInTheDocument();
    expect(screen.queryByText('My Team')).not.toBeInTheDocument();
    expect(screen.getByText('Task History')).toBeInTheDocument();
  });
});
