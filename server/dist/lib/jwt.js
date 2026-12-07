import jwt from 'jsonwebtoken';
import { config } from '../config.js';
export function signSuperToken() {
    return jwt.sign({ scope: 'super' }, config.jwtSecret, { expiresIn: '24h' });
}
export function signTenantToken(tenantId) {
    return jwt.sign({ scope: 'tenant', tenantId }, config.jwtSecret, { expiresIn: '12h' });
}
export function verifyToken(token) {
    try {
        const payload = jwt.verify(token, config.jwtSecret);
        if (payload.scope === 'super' || payload.scope === 'tenant')
            return payload;
        return null;
    }
    catch {
        return null;
    }
}
