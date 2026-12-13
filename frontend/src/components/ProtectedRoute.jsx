import { Navigate } from 'react-router-dom';
import { useAuth, homePath } from '../context/AuthContext';
import Loader from './Loader';

// Only logged-in users (optionally of a given role) can see the children.
// NOTE: this only controls the UI. The real security is in the backend middleware.
export default function ProtectedRoute({ role, children }) {
  const { user, checking } = useAuth();

  if (checking) return <Loader text="Checking your session…" />;
  if (!user) return <Navigate to="/login" replace />;
  if (role && user.role !== role) return <Navigate to={homePath(user)} replace />;
  return children;
}
