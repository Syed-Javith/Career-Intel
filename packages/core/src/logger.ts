import { pino, type Logger } from 'pino';
import { loadConfig } from './config.ts';

/**
 * Field names that may hold document text, prompts or answers. They are removed
 * from every log line (top level and one level down), so a careless
 * `log.info({ chunk })` cannot leak a resume into the logs.
 */
const SENSITIVE_KEYS = [
  'text',
  'content',
  'prompt',
  'source',
  'rawText',
  'answer',
  'snippet',
  'email',
  'phone',
];

export const REDACT_PATHS = [
  ...SENSITIVE_KEYS,
  ...SENSITIVE_KEYS.map((k) => `*.${k}`),
  'req.headers.authorization',
  'req.headers.cookie',
];

export function createLogger(service: string, destination?: pino.DestinationStream): Logger {
  const config = loadConfig();
  return pino(
    {
      name: service,
      level: config.NODE_ENV === 'test' && !destination ? 'silent' : config.LOG_LEVEL,
      base: { service },
      redact: { paths: REDACT_PATHS, remove: true },
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    destination,
  );
}

export type { Logger };
