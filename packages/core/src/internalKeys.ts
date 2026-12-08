import { generateKeyPairSync } from 'node:crypto';

/**
 * A new Ed25519 key pair for service tokens (see internalAuth.ts), each as
 * base64-encoded PEM so it fits on one line in .env. Uses only node:crypto, so
 * `npm run setup` works on a fresh clone, before `npm install`.
 */
export function generateInternalKeyPair(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const b64 = (pem: string) => Buffer.from(pem, 'utf8').toString('base64');
  return { privateKey: b64(privateKey), publicKey: b64(publicKey) };
}
