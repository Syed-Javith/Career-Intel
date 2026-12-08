import { importPKCS8, importSPKI, jwtVerify, SignJWT, type CryptoKey } from 'jose';
import { z } from 'zod';

/**
 * Authentication between the api and the ai service.
 *
 * The api signs a short-lived token for every internal call; the ai service
 * verifies it with the public key. Asymmetric on purpose: the ai service can
 * check tokens but cannot mint them, so a compromised ai container cannot
 * impersonate the api. The workspace id travels as the signed subject, so the
 * ai service never takes it from a request body.
 *
 * Keys are PEM, base64-encoded onto one line so they fit in .env.
 */
export const INTERNAL_ISSUER = 'ci-api';
export const INTERNAL_AUDIENCE = 'ci-ai';
export const INTERNAL_TOKEN_TTL_SECONDS = 60;
const ALG = 'EdDSA';
const CLOCK_TOLERANCE_SECONDS = 5;

export class InternalAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InternalAuthError';
  }
}

export interface InternalClaims {
  workspaceId: string;
  requestId: string;
}

const Claims = z.object({ sub: z.string().uuid(), jti: z.string().min(1).max(64) });

const pem = (base64: string): string => Buffer.from(base64, 'base64').toString('utf8');

export function loadSigningKey(privateKeyBase64: string): Promise<CryptoKey> {
  return importPKCS8(pem(privateKeyBase64), ALG);
}

export function loadVerifyKey(publicKeyBase64: string): Promise<CryptoKey> {
  return importSPKI(pem(publicKeyBase64), ALG);
}

export function signInternalToken(key: CryptoKey, claims: InternalClaims): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: ALG })
    .setIssuer(INTERNAL_ISSUER)
    .setAudience(INTERNAL_AUDIENCE)
    .setSubject(claims.workspaceId)
    .setJti(claims.requestId)
    .setIssuedAt()
    .setExpirationTime(`${INTERNAL_TOKEN_TTL_SECONDS}s`)
    .sign(key);
}

/** Returns the verified claims, or throws InternalAuthError. Never says why to the caller. */
export async function verifyInternalToken(key: CryptoKey, token: string): Promise<InternalClaims> {
  try {
    const { payload } = await jwtVerify(token, key, {
      issuer: INTERNAL_ISSUER,
      audience: INTERNAL_AUDIENCE,
      algorithms: [ALG],
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      requiredClaims: ['exp', 'iat', 'sub', 'jti'],
    });
    const claims = Claims.parse(payload);
    return { workspaceId: claims.sub, requestId: claims.jti };
  } catch {
    throw new InternalAuthError('invalid internal token');
  }
}
