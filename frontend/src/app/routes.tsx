import { Suspense } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useSession } from "./session";
import { Login } from "@/features/access/Login";
import { PatientHome } from "@/features/patient/PatientHome";
import { AppLayout } from "@/components/AppLayout";
import { RouteErrorBoundary } from "./ErrorBoundary";
import { PageLoadingState } from "@/components/page/PageState";
import {
  getDefaultLandingPath,
  canAccessRoute,
  protectedRouteMatches,
} from "./route-manifest";
export function AppRoutes() {
  const { session } = useSession();
  const path = useLocation().pathname;
  if (!session)
    return (
      <Routes>
        <Route
          path="/login/patient"
          element={<Login key="patient" staff={false} />}
        />
        <Route path="/login/staff" element={<Login key="staff" staff />} />
        <Route
          path="*"
          element={
            <Navigate
              replace
              to={path === "/patient" ? "/login/patient" : "/login/staff"}
            />
          }
        />
      </Routes>
    );
  if (session.role === "patient")
    return (
      <Routes>
        <Route path="/patient" element={<PatientHome />} />
        <Route path="*" element={<Navigate replace to="/patient" />} />
      </Routes>
    );
  return (
    <Routes>
      <Route element={<AppLayout />}>
        {protectedRouteMatches
          .filter((m) => canAccessRoute(session, m))
          .map(({ route }) => {
            const Component = route.component;
            return (
              <Route
                key={route.path}
                path={route.path}
                element={
                  <RouteErrorBoundary>
                    <Suspense fallback={<PageLoadingState />}>
                      <Component />
                    </Suspense>
                  </RouteErrorBoundary>
                }
              />
            );
          })}
      </Route>
      <Route
        path="*"
        element={
          <Navigate
            replace
            to={getDefaultLandingPath(session) || "/login/staff"}
          />
        }
      />
    </Routes>
  );
}
