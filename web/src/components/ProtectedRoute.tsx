import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { getToken } from '../api/client';

export function ProtectedRoute({
  scope,
  redirectTo,
  children,
}: {
  scope: 'super' | 'panel';
  redirectTo: string;
  children: ReactNode;
}) {
  const token = getToken(scope);
  if (!token) return <Navigate to={redirectTo} replace />;
  return <>{children}</>;
}
