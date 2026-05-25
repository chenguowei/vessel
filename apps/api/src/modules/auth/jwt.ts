import { SignJWT, jwtVerify } from 'jose';
import { config } from '../../config.js';
import type { Role } from '@newvessel/shared';

const secret = new TextEncoder().encode(config.JWT_SECRET);

export interface UserTokenPayload {
  uid: string;
  tid: string;
  role: Role;
}

export interface SessionTokenPayload {
  sid: string;
  tid: string;
  purpose: 'session';
}

export async function signUserToken(payload: UserTokenPayload): Promise<string> {
  return await new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .setSubject(payload.uid)
    .setAudience('newvessel-api')
    .sign(secret);
}

export async function verifyUserToken(token: string): Promise<UserTokenPayload> {
  const { payload } = await jwtVerify(token, secret, { audience: 'newvessel-api' });
  return {
    uid: payload.uid as string,
    tid: payload.tid as string,
    role: payload.role as Role,
  };
}

export async function signSessionToken(sessionId: string, tenantId: string): Promise<string> {
  return await new SignJWT({ sid: sessionId, tid: tenantId, purpose: 'session' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('24h')
    .setAudience('newvessel-session')
    .sign(secret);
}

export async function verifySessionToken(token: string): Promise<SessionTokenPayload> {
  const { payload } = await jwtVerify(token, secret, { audience: 'newvessel-session' });
  if (payload.purpose !== 'session') throw new Error('invalid token purpose');
  return {
    sid: payload.sid as string,
    tid: payload.tid as string,
    purpose: 'session',
  };
}
