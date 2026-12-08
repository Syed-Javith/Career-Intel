import { describe, expect, it } from 'vitest';
import { databaseUrl, parseConfig } from '../src/config.ts';

describe('parseConfig', () => {
  it('treats empty variables as unset, so defaults apply', () => {
    // docker compose passes `${CHAT_MODEL:-}` as an empty string when it is not set.
    const config = parseConfig({ CHAT_MODEL: '', LOG_LEVEL: '', DB_PORT: '' });
    expect(config.CHAT_MODEL).toBeUndefined();
    expect(config.LOG_LEVEL).toBe('info');
    expect(config.DB_PORT).toBe(5433);
  });

  it('rejects invalid values with the variable name', () => {
    expect(() => parseConfig({ AI_ROLE: 'both' })).toThrow(/AI_ROLE/);
  });
});

describe('databaseUrl', () => {
  it('connects each service as its own role', () => {
    const config = parseConfig({ DB_HOST: 'db', DB_PORT: '5432', DB_API_PASSWORD: 'p', DB_AI_PASSWORD: 'q' });
    expect(databaseUrl(config, 'api')).toBe('postgres://ci_api:p@db:5432/career');
    expect(databaseUrl(config, 'ai')).toBe('postgres://ci_ai:q@db:5432/career');
  });

  it('encodes any character in the password', () => {
    const config = parseConfig({ DB_ADMIN_PASSWORD: 'a/b@c:d' });
    const url = new URL(databaseUrl(config, 'admin'));
    expect(url.username).toBe('career');
    expect(decodeURIComponent(url.password)).toBe('a/b@c:d');
    expect(url.host).toBe('localhost:5433');
  });

  it('says how to fix a missing password', () => {
    expect(() => databaseUrl(parseConfig({}), 'api')).toThrow(/DB_API_PASSWORD.*npm run setup/);
  });
});
