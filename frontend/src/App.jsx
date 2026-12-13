import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth, homePath } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import DashboardLayout from './components/DashboardLayout';
import Loader from './components/Loader';

import Login from './pages/Login';
import Register from './pages/Register';
import VerifyEmail from './pages/VerifyEmail';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import NotFound from './pages/NotFound';
import ResultDetail from './pages/ResultDetail';

import AdminDashboard from './pages/admin/AdminDashboard';
import ManageCategories from './pages/admin/ManageCategories';
import ManageQuestions from './pages/admin/ManageQuestions';
import ManageUsers from './pages/admin/ManageUsers';
import AllResults from './pages/admin/AllResults';
import ManageTests from './pages/admin/ManageTests';
import TestBuilder from './pages/admin/TestBuilder';
import AdminAttempts from './pages/admin/AdminAttempts';
import GradeAttempt from './pages/admin/GradeAttempt';
import LiveMonitor from './pages/admin/LiveMonitor';
import TeacherDashboard from './pages/teacher/TeacherDashboard';

import StudentDashboard from './pages/student/StudentDashboard';
import TakeQuiz from './pages/student/TakeQuiz';
import MyResults from './pages/student/MyResults';
import Performance from './pages/student/Performance';
import StudentTests from './pages/student/StudentTests';
import TestInstructions from './pages/student/TestInstructions';
import TakeTest from './pages/student/TakeTest';

// "/" sends the user to the right place for their role
function Home() {
  const { user, checking } = useAuth();
  if (checking) return <Loader />;
  return <Navigate to={user ? homePath(user) : '/login'} replace />;
}

// Login/register pages are not useful for someone already logged in
function GuestOnly({ children }) {
  const { user, checking } = useAuth();
  if (checking) return <Loader />;
  return user ? <Navigate to={homePath(user)} replace /> : children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
      <Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />
      <Route path="/verify-email" element={<GuestOnly><VerifyEmail /></GuestOnly>} />
      <Route path="/forgot-password" element={<GuestOnly><ForgotPassword /></GuestOnly>} />
      {/* Public on purpose: the emailed link must work even if another account is logged in */}
      <Route path="/reset-password/:token" element={<ResetPassword />} />

      <Route path="/admin" element={<ProtectedRoute role="admin"><DashboardLayout /></ProtectedRoute>}>
        <Route index element={<AdminDashboard />} />
        <Route path="categories" element={<ManageCategories />} />
        <Route path="questions" element={<ManageQuestions />} />
        <Route path="tests" element={<ManageTests />} />
        <Route path="tests/:id" element={<TestBuilder />} />
        <Route path="tests/:id/attempts" element={<AdminAttempts />} />
        <Route path="tests/:id/live" element={<LiveMonitor />} />
        <Route path="attempts/:attemptId" element={<GradeAttempt />} />
        <Route path="teachers" element={<ManageUsers role="teacher" />} />
        <Route path="students" element={<ManageUsers role="student" />} />
        <Route path="results" element={<AllResults />} />
        <Route path="results/:id" element={<ResultDetail />} />
      </Route>

      <Route path="/teacher" element={<ProtectedRoute role="teacher"><DashboardLayout /></ProtectedRoute>}>
        <Route index element={<TeacherDashboard />} />
        <Route path="tests" element={<ManageTests />} />
        <Route path="questions" element={<ManageQuestions />} />
        <Route path="tests/:id" element={<TestBuilder />} />
        <Route path="tests/:id/attempts" element={<AdminAttempts />} />
        <Route path="tests/:id/live" element={<LiveMonitor />} />
        <Route path="attempts/:attemptId" element={<GradeAttempt />} />
      </Route>

      <Route path="/student" element={<ProtectedRoute role="student"><DashboardLayout /></ProtectedRoute>}>
        <Route index element={<StudentDashboard />} />
        <Route path="quiz/:categoryId" element={<TakeQuiz />} />
        <Route path="result/:id" element={<ResultDetail />} />
        <Route path="results" element={<MyResults />} />
        <Route path="tests" element={<StudentTests />} />
        <Route path="tests/:testId" element={<TestInstructions />} />
        <Route path="attempt/:id" element={<TakeTest />} />
        <Route path="performance" element={<Performance />} />
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
