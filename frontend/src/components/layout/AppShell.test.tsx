import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@/hooks/useTheme';
import { AppShell } from './AppShell';

const mockMatchMedia = (matches: boolean) => {
  window.matchMedia = vi.fn().mockReturnValue({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() });
};

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove('dark');
  mockMatchMedia(false);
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

describe('AppShell theme toggle', () => {
  it('toggles cleanly between light and dark on consecutive clicks', () => {
    render(<ThemeProvider><MemoryRouter><AppShell role="SUPER_ADMIN" /></MemoryRouter></ThemeProvider>);
    const btn = screen.getByRole('button', { name: 'Switch to dark mode' });
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    fireEvent.click(btn);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(screen.getByRole('button', { name: 'Switch to light mode' })).toHaveAttribute('data-theme', 'dark');

    fireEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toHaveAttribute('data-theme', 'light');
  });

  it('respects system dark mode on first render and switches to light on click', () => {
    mockMatchMedia(true);
    render(<ThemeProvider><MemoryRouter><AppShell role="SUPER_ADMIN" /></MemoryRouter></ThemeProvider>);
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    const btn = screen.getByRole('button', { name: 'Switch to light mode' });
    fireEvent.click(btn);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toHaveAttribute('data-theme', 'light');
  });
});
