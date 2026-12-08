import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * The model download cache, at the project root whichever folder a dev script
 * runs from (npm runs workspace scripts inside apps/<name>). Docker overrides it
 * with MODEL_CACHE_DIR=/models, a named volume.
 */
const DEFAULT_MODEL_CACHE = fileURLToPath(new URL('../../../.model-cache', import.meta.url));

/**
 * All runtime configuration, validated once at startup. Secrets (database
 * passwords, the internal signing keys, the LLM key) have no defaults:
 * `npm run setup` writes them to .env, and docker compose hands each service
 * only the ones it needs.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  /** Postgres. Each service connects as its own role; see databaseUrl(). */
  DB_HOST: z.string().default('localhost'),
  DB_PORT: z.coerce.number().int().positive().default(5433),
  DB_NAME: z.string().default('career'),
  DB_ADMIN_PASSWORD: z.string().min(1).optional(),
  DB_API_PASSWORD: z.string().min(1).optional(),
  DB_AI_PASSWORD: z.string().min(1).optional(),

  /** api: public HTTP port, and where it reaches the ai service. */
  PORT: z.coerce.number().int().positive().default(8080),
  AI_URL: z.string().url().default('http://localhost:8090'),
  /** ai: which process to run from the same code (HTTP for chat and fit, or the ingestion queue). */
  AI_ROLE: z.enum(['http', 'ingest']).default('http'),
  AI_PORT: z.coerce.number().int().positive().default(8090),
  AI_INGEST_HEALTH_PORT: z.coerce.number().int().positive().default(8081),

  /** Base64 PEM, from `npm run setup`. The api holds the private key, the ai service the public one. */
  INTERNAL_JWT_PRIVATE_KEY: z.string().min(1).optional(),
  INTERNAL_JWT_PUBLIC_KEY: z.string().min(1).optional(),

  /** Which LLM provider to use. Gemini is the default because it has a free tier. */
  LLM_PROVIDER: z.enum(['google', 'anthropic']).default('google'),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  /** Override the provider's default models (see MODEL_DEFAULTS in llm.ts). */
  CHAT_MODEL: z.string().optional(),
  EXTRACT_MODEL: z.string().optional(),
  CHAT_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(1500),
  CHAT_MAX_STEPS: z.coerce.number().int().positive().default(5),
  CHAT_HISTORY_TOKEN_BUDGET: z.coerce.number().int().positive().default(4000),

  EMBED_MODEL: z.string().default('Xenova/bge-small-en-v1.5'),
  MODEL_CACHE_DIR: z.string().default(DEFAULT_MODEL_CACHE),

  MAX_JOBS_PER_WORKSPACE: z.coerce.number().int().positive().default(10),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(5 * 1024 * 1024),
  MAX_JOB_TEXT_CHARS: z.coerce.number().int().positive().default(20_000),
});

export type Config = z.infer<typeof EnvSchema>;

/**
 * Empty variables count as unset, so their defaults apply: docker compose
 * passes `${CHAT_MODEL:-}` as "" when .env does not set it.
 */
export function parseConfig(env: NodeJS.ProcessEnv): Config {
  const set = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined && value !== ''));
  const parsed = EnvSchema.safeParse(set);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${issues}`);
  }
  return parsed.data;
}

let cached: Config | undefined;

/** The process configuration, parsed once. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  cached ??= parseConfig(env);
  return cached;
}

/**
 * The database roles. `admin` owns the schema and runs migrations (and the
 * integration tests); the services get least-privilege roles, created and
 * granted by the migrate step.
 */
export const DB_ROLES = {
  admin: { user: 'career', password: 'DB_ADMIN_PASSWORD' },
  api: { user: 'ci_api', password: 'DB_API_PASSWORD' },
  ai: { user: 'ci_ai', password: 'DB_AI_PASSWORD' },
} as const;
export type DbRole = keyof typeof DB_ROLES;

export function databaseUrl(config: Config, role: DbRole): string {
  const { user, password: passwordVar } = DB_ROLES[role];
  const password = config[passwordVar];
  if (!password) throw new Error(`${passwordVar} is not set. Run \`npm run setup\` to create it.`);
  const url = new URL(`postgres://${config.DB_HOST}:${config.DB_PORT}/${config.DB_NAME}`);
  url.username = user;
  url.password = password; // URL-encodes, so any generated character is safe
  return url.toString();
}

/** A required secret, with a message that says how to get it. */
export function requireSecret(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is not set. Run \`npm run setup\` to create it.`);
  return value;
}
