import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./lib/auth";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { Layout } from "./components/Layout";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";
import { Activity } from "./pages/Activity";
import { Applications } from "./pages/Applications";
import { Websites } from "./pages/Websites";
import { Reports } from "./pages/Reports";
import { Profile } from "./pages/Profile";
import { Settings } from "./pages/Settings";
import { AdminDashboard } from "./pages/admin/AdminDashboard";
import { Employees } from "./pages/admin/Employees";
import { EmployeeDetail } from "./pages/admin/EmployeeDetail";
import { Devices } from "./pages/admin/Devices";
import { IdleSettings } from "./pages/admin/IdleSettings";

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />

          {/* Requires authentication */}
          <Route element={<ProtectedRoute />}>
            <Route element={<Layout />}>
              {/* Shared pages */}
              <Route path="/reports" element={<Reports />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/settings" element={<Settings />} />

              {/* Employee-only */}
              <Route element={<ProtectedRoute role="employee" />}>
                <Route path="/" element={<Dashboard />} />
                <Route path="/activity" element={<Activity />} />
                <Route path="/applications" element={<Applications />} />
                <Route path="/websites" element={<Websites />} />
              </Route>

              {/* Admin-only */}
              <Route element={<ProtectedRoute role="admin" />}>
                <Route path="/admin" element={<AdminDashboard />} />
                <Route path="/admin/employees" element={<Employees />} />
                <Route path="/admin/employees/:id" element={<EmployeeDetail />} />
                <Route path="/admin/devices" element={<Devices />} />
                <Route path="/admin/idle-settings" element={<IdleSettings />} />
              </Route>
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
