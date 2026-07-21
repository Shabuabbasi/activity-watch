import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Spinner } from "./ui";
import type { Role } from "../lib/types";

// Guards routes: requires authentication and, optionally, a specific role.
export function ProtectedRoute({ role }: { role?: Role }) {
  const { user, loading } = useAuth();

  if (loading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (role && user.role !== role) {
    return <Navigate to={user.role === "admin" ? "/admin" : "/"} replace />;
  }
  return <Outlet />;
}
