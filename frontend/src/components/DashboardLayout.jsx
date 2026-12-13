import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Brand from './Brand';

const LINKS = {
  admin: [
    { to: '/admin', label: 'Dashboard', end: true },
    { to: '/admin/categories', label: 'Categories' },
    { to: '/admin/tests', label: 'All tests' },
    { to: '/admin/questions', label: 'Practice questions' },
    { to: '/admin/teachers', label: 'Teachers' },
    { to: '/admin/students', label: 'Students' },
    { to: '/admin/results', label: 'Results' },
  ],
  teacher: [
    { to: '/teacher', label: 'Dashboard', end: true },
    { to: '/teacher/tests', label: 'My tests' },
    { to: '/teacher/questions', label: 'Practice questions' },
  ],
  student: [
    { to: '/student', label: 'Dashboard', end: true },
    { to: '/student/tests', label: 'Tests' },
    { to: '/student/results', label: 'My results' },
    { to: '/student/performance', label: 'Performance' },
  ],
};

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="app">
      <header className="topbar">
        <Brand />
        <div className="topbar-user">
          <span className="user-chip">
            <strong>{user.name}</strong>
            <span className="muted">{{ admin: 'Administrator', teacher: 'Teacher', student: 'Student' }[user.role]}</span>
          </span>
          <button className="btn btn-ghost btn-sm" onClick={handleLogout}>Log out</button>
        </div>
      </header>

      <div className="body">
        <nav className="sidebar" aria-label="Main navigation">
          {LINKS[user.role].map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => (isActive ? 'active' : '')}>
              {l.label}
            </NavLink>
          ))}
        </nav>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
