import axios from 'axios';

// One Axios instance used by the whole app
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api',
});

// Attach the JWT (if any) to every request
api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem('qm_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// If the token is expired/invalid, log the user out
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const url = error.config?.url || '';
    const isAuthForm = url.startsWith('/auth/login') || url.startsWith('/auth/register');
    const blocked = error.response?.status === 403 && /blocked/i.test(error.response?.data?.message || '');
    if ((error.response?.status === 401 || blocked) && !isAuthForm) {
      sessionStorage.removeItem('qm_token');
      sessionStorage.removeItem('qm_user');
      if (window.location.pathname !== '/login') window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

// Turns any Axios error into a readable message
export const getErrorMessage = (error) => {
  if (error.response?.data?.message) return error.response.data.message;
  if (error.request) return 'Cannot reach the server. Make sure the backend is running.';
  return error.message || 'Something went wrong';
};

export default api;
