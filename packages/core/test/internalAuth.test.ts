import { SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  InternalAuthError,
  INTERNAL_AUDIENCE,
  INTERNAL_ISSUER,
  loadSigningKey,
  loadVerifyKey,
  signInternalToken,
  verifyInternalToken,
} from '../src/internalAuth.ts';
import { generateInternalKeyPair } from '../src/internalKeys.ts';

const WORKSPACE = '0e856a27-4116-4645-ada4-13b5551f68ac';
type SigningKey = Awaited<ReturnType<typeof loadSigningKey>>;
type VerifyKey = Awaited<ReturnType<typeof loadVerifyKey>>;

let signing: SigningKey;
let verifying: VerifyKey;
let otherSigning: SigningKey;

beforeAll(async () => {
  const pair = generateInternalKeyPair();
  signing = await loadSigningKey(pair.privateKey);
  verifying = await loadVerifyKey(pair.publicKey);
  otherSigning = await loadSigningKey((generateInternalKeyPair()).privateKey);
});

/** A token with chosen claims, signed by `key`, to test what verify rejects. */
function forge(key: SigningKey, claims: { aud?: string; iss?: string; sub?: string; exp?: number }) {
  const now = Math.floor(Date.now() / 1000);
  const jwt = new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setIssuedAt(now - 120).setJti('req-12345678');
  if (claims.sub !== undefined) jwt.setSubject(claims.sub);
  return jwt
    .setIssuer(claims.iss ?? INTERNAL_ISSUER)
    .setAudience(claims.aud ?? INTERNAL_AUDIENCE)
    .setExpirationTime(claims.exp ?? now + 60)
    .sign(key);
}

describe('internal service tokens', () => {
  it('round-trips the workspace id and request id', async () => {
    const token = await signInternalToken(signing, { workspaceId: WORKSPACE, requestId: 'req-12345678' });
    await expect(verifyInternalToken(verifying, token)).resolves.toEqual({ workspaceId: WORKSPACE, requestId: 'req-12345678' });
  });

  it('rejects a token signed with another key', async () => {
    const token = await signInternalToken(otherSigning, { workspaceId: WORKSPACE, requestId: 'req-12345678' });
    await expect(verifyInternalToken(verifying, token)).rejects.toBeInstanceOf(InternalAuthError);
  });

  it('rejects an expired token', async () => {
    const token = await forge(signing, { sub: WORKSPACE, exp: Math.floor(Date.now() / 1000) - 30 });
    await expect(verifyInternalToken(verifying, token)).rejects.toBeInstanceOf(InternalAuthError);
  });

  it('rejects a token meant for another audience or from another issuer', async () => {
    await expect(verifyInternalToken(verifying, await forge(signing, { sub: WORKSPACE, aud: 'ci-billing' }))).rejects.toBeInstanceOf(InternalAuthError);
    await expect(verifyInternalToken(verifying, await forge(signing, { sub: WORKSPACE, iss: 'ci-web' }))).rejects.toBeInstanceOf(InternalAuthError);
  });

  it('rejects a token whose subject is not a workspace id', async () => {
    await expect(verifyInternalToken(verifying, await forge(signing, { sub: 'all-workspaces' }))).rejects.toBeInstanceOf(InternalAuthError);
    await expect(verifyInternalToken(verifying, await forge(signing, {}))).rejects.toBeInstanceOf(InternalAuthError);
  });

  it('rejects garbage and alg=none tokens', async () => {
    await expect(verifyInternalToken(verifying, 'not-a-token')).rejects.toBeInstanceOf(InternalAuthError);
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(`{"sub":"${WORKSPACE}","aud":"${INTERNAL_AUDIENCE}","iss":"${INTERNAL_ISSUER}"}`).toString('base64url')}.`;
    await expect(verifyInternalToken(verifying, none)).rejects.toBeInstanceOf(InternalAuthError);
  });

  it('refuses to load a key that is not valid base64 PEM', async () => {
    await expect(loadVerifyKey('bm90IGEga2V5')).rejects.toThrow();
  });
});
