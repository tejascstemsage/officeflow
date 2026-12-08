import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RequireAuth } from './RequireAuth';

const state: { status: string; user: unknown } = { status: 'anonymous', user: null };
vi.mock('./AuthProvider', () => ({ useAuth: () => state }));

const tree = (path: string) => (
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/login" element={<p>login page</p>} />
      <Route path="/unauthorized" element={<p>no access</p>} />
      <Route element={<RequireAuth roles={['SUPER_ADMIN']} />}><Route path="/admin" element={<p>admin area</p>} /></Route>
    </Routes>
  </MemoryRouter>
);

describe('RequireAuth', () => {
  it('sends anonymous visitors to sign in', () => {
    Object.assign(state, { status: 'anonymous', user: null });
    render(tree('/admin'));
    expect(screen.getByText('login page')).toBeInTheDocument();
  });
  it('blocks roles that are not allowed', () => {
    Object.assign(state, { status: 'authenticated', user: { role: 'SUB_USER' } });
    render(tree('/admin'));
    expect(screen.getByText('no access')).toBeInTheDocument();
  });
  it('lets permitted roles through', () => {
    Object.assign(state, { status: 'authenticated', user: { role: 'SUPER_ADMIN' } });
    render(tree('/admin'));
    expect(screen.getByText('admin area')).toBeInTheDocument();
  });
});
