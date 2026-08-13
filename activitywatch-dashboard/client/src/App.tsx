import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./lib/auth";
import { ThemeProvider } from "./lib/theme";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { Layout } from "./components/Layout";
import { Spinner } from "./components/ui";
import { Login } from "./pages/Login";

// Lazy-loaded so a given session only ever downloads the JS for the section
// it can reach: an employee never pulls in the admin pages (Employees,
// Devices, IdleSettings, etc.) and vice versa. Login stays a static import
// since it's the first thing an unauthenticated visitor needs.
const Dashboard = lazy(() => import("./pages/Dashboard").then((m) => ({ default: m.Dashboard })));
const Activity = lazy(() => import("./pages/Activity").then((m) => ({ default: m.Activity })));
const Applications = lazy(() => import("./pages/Applications").then((m) => ({ default: m.Applications })));
const Websites = lazy(() => import("./pages/Websites").then((m) => ({ default: m.Websites })));
const Reports = lazy(() => import("./pages/Reports").then((m) => ({ default: m.Reports })));
const Profile = lazy(() => import("./pages/Profile").then((m) => ({ default: m.Profile })));
const Settings = lazy(() => import("./pages/Settings").then((m) => ({ default: m.Settings })));
const AdminDashboard = lazy(() => import("./pages/admin/AdminDashboard").then((m) => ({ default: m.AdminDashboard })));
const Employees = lazy(() => import("./pages/admin/Employees").then((m) => ({ default: m.Employees })));
const EmployeeDetail = lazy(() => import("./pages/admin/EmployeeDetail").then((m) => ({ default: m.EmployeeDetail })));
const Devices = lazy(() => import("./pages/admin/Devices").then((m) => ({ default: m.Devices })));
const IdleSettings = lazy(() => import("./pages/admin/IdleSettings").then((m) => ({ default: m.IdleSettings })));

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Suspense fallback={<Spinner />}>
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
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
