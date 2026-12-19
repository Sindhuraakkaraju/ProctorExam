import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, RequireRole, homeFor, useAuth } from './auth.jsx';
import { ThemeProvider } from './theme.jsx';
import { ToastProvider } from './components/ui.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import { ForgotPassword, Landing, ResetPassword } from './pages/Public.jsx';
import { NotificationsPage, ProfilePage, SettingsPage } from './pages/Account.jsx';
import TakeExam from './pages/student/TakeExam.jsx';
import ProfileCompletion from './pages/student/ProfileCompletion.jsx';
import { StudentAnalytics, StudentDashboard, StudentExams, StudentHistory, StudentResult } from './pages/student/StudentPages.jsx';
import AdminDashboard from './pages/admin/AdminDashboard.jsx';
import AdminExams from './pages/admin/AdminExams.jsx';
import ExamEditor from './pages/admin/ExamEditor.jsx';
import AdminCandidates, { CandidateDetail } from './pages/admin/AdminCandidates.jsx';
import AdminResults, { AdminResultDetail } from './pages/admin/AdminResults.jsx';
import AdminProctoring from './pages/admin/AdminProctoring.jsx';
import AdminAnalytics from './pages/admin/AdminAnalytics.jsx';
import AdminAcademic from './pages/admin/AdminAcademic.jsx';
import EmailReports from './pages/admin/EmailReports.jsx';
import CameraCheck from './pages/CameraCheck.jsx';
import FaceEnrollment from './pages/admin/FaceEnrollment.jsx';
import { FacultyInsights, ManagementAnalytics, StudentPerformance } from './pages/Analytics.jsx';
import { AccountRequests, Announcements, AuditLog, FacultyAccounts, FacultyApprovals, ManagementDashboard } from './pages/management/Management.jsx';
import SubjectManagement from './pages/management/SubjectManagement.jsx';

const STAFF = ['admin', 'management'];
const EVERYONE = ['student', 'admin', 'management'];

function Fallback() {
  const { user } = useAuth();
  return <Navigate to={user ? homeFor(user) : '/'} replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              {/* Exam runs full-screen and distraction-free, outside the sidebar layout */}
              <Route path="/student/exam/:id" element={<RequireRole role="student"><TakeExam /></RequireRole>} />
              {/* Pages for every signed-in role */}
              <Route element={<RequireRole role={EVERYONE}><Layout /></RequireRole>}>
                <Route path="/profile" element={<ProfilePage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/notifications" element={<NotificationsPage />} />
              </Route>
              <Route path="/student" element={<RequireRole role="student"><Layout /></RequireRole>}>
                <Route path="dashboard" element={<StudentDashboard />} />
                <Route path="profile" element={<ProfileCompletion />} />
                <Route path="exams" element={<StudentExams />} />
                <Route path="result/:id" element={<StudentResult />} />
                <Route path="performance" element={<StudentPerformance />} />
                <Route path="analytics" element={<StudentAnalytics />} />
                <Route path="history" element={<StudentHistory />} />
                <Route path="camera-check" element={<CameraCheck />} />
              </Route>
              <Route path="/admin" element={<RequireRole role={STAFF}><Layout /></RequireRole>}>
                <Route path="dashboard" element={<AdminDashboard />} />
                <Route path="insights" element={<FacultyInsights />} />
                <Route path="exams" element={<AdminExams />} />
                <Route path="exams/create" element={<ExamEditor />} />
                <Route path="exams/:id/edit" element={<ExamEditor />} />
                <Route path="candidates" element={<AdminCandidates />} />
                <Route path="candidates/:id" element={<CandidateDetail />} />
                <Route path="results" element={<AdminResults />} />
                <Route path="results/:id" element={<AdminResultDetail />} />
                <Route path="proctoring" element={<AdminProctoring />} />
                <Route path="faculty" element={<Navigate to="/management/faculty" replace />} />
                <Route path="analytics" element={<AdminAnalytics />} />
                <Route path="reports" element={<EmailReports />} />
                <Route path="academic" element={<AdminAcademic />} />
                <Route path="face" element={<FaceEnrollment />} />
                <Route path="camera-check" element={<CameraCheck />} />
              </Route>
              <Route path="/management" element={<RequireRole role="management"><Layout /></RequireRole>}>
                <Route path="dashboard" element={<ManagementDashboard />} />
                <Route path="analytics" element={<ManagementAnalytics />} />
                <Route path="approvals" element={<FacultyApprovals />} />
                <Route path="faculty" element={<FacultyAccounts />} />
                <Route path="subjects" element={<SubjectManagement />} />
                <Route path="requests" element={<AccountRequests />} />
                <Route path="announcements" element={<Announcements />} />
                <Route path="audit" element={<AuditLog />} />
              </Route>
              <Route path="*" element={<Fallback />} />
            </Routes>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
