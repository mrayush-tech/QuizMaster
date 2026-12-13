import { createContext, useContext, useEffect, useState } from 'react';
import api from '../api/axios';

const AuthContext = createContext(null);

export const homePath = (user) => (user?.role === 'admin' ? '/admin' : user?.role === 'teacher' ? '/teacher' : '/student');
// Base path of the teacher/admin pages (they share the same screens)
export const staffBase = (user) => (user?.role === 'admin' ? '/admin' : '/teacher');

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem('qm_user'));
    } catch {
      return null;
    }
  });
  // true while we verify a saved token with the backend
  const [checking, setChecking] = useState(Boolean(sessionStorage.getItem('qm_token')));

  useEffect(() => {
    if (!sessionStorage.getItem('qm_token')) {
      setChecking(false);
      return;
    }
    api
      .get('/auth/me')
      .then(({ data }) => {
        setUser(data);
        sessionStorage.setItem('qm_user', JSON.stringify(data));
      })
      .catch(() => {})
      .finally(() => setChecking(false));
  }, []);

  const saveSession = ({ token, ...profile }) => {
    sessionStorage.setItem('qm_token', token);
    sessionStorage.setItem('qm_user', JSON.stringify(profile));
    setUser(profile);
    return profile;
  };

  const login = async (email, password) => {
    const { data } = await api.post('/auth/login', { email, password });
    return saveSession(data);
  };

  // Registration does NOT log in: a 6-digit code is e-mailed first (see VerifyEmail page)
  const register = async (name, email, password, role = 'student', teacherCode = '') => {
    const { data } = await api.post('/auth/register', { name, email, password, role, ...(role === 'teacher' ? { teacherCode } : {}) });
    return data;
  };

  // The right code activates the account and logs the user in
  const verifyEmail = async (email, otp) => {
    const { data } = await api.post('/auth/verify-email', { email, otp });
    return saveSession(data);
  };

  const resendOtp = async (email) => {
    const { data } = await api.post('/auth/resend-otp', { email });
    return data;
  };

  const logout = () => {
    sessionStorage.removeItem('qm_token');
    sessionStorage.removeItem('qm_user');
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, checking, login, register, verifyEmail, resendOtp, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
