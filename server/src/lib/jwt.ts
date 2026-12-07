import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export interface SuperPayload {
  scope: 'super';
}

export interface TenantPayload {
  scope: 'tenant';
  tenantId: string;
}

export type AuthPayload = SuperPayload | TenantPayload;

export function signSuperToken(): string {
  return jwt.sign({ scope: 'super' } satisfies SuperPayload, config.jwtSecret, { expiresIn: '24h' });
}

export function signTenantToken(tenantId: string): string {
  return jwt.sign({ scope: 'tenant', tenantId } satisfies TenantPayload, config.jwtSecret, { expiresIn: '12h' });
}

export function verifyToken(token: string): AuthPayload | null {
  try {
    const payload = jwt.verify(token, config.jwtSecret) as AuthPayload;
    if (payload.scope === 'super' || payload.scope === 'tenant') return payload;
    return null;
  } catch {
    return null;
  }
}
