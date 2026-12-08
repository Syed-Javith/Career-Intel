# Career Intel: conventions for AI coding assistants

Read this before changing code. These rules are the project's standards; a change
that breaks one is wrong even if it works.

## Shape
- npm workspaces. `packages/core` is shared code only (config, db, embedder,
  guards, schemas, queue, service tokens). `apps/api` is the public edge:
  validation, rate limits, uploads, and the relay to ai. `apps/ai` makes every
  model call: chat and fit over internal HTTP (`AI_ROLE=http`) and ingestion from
  the queue (`AI_ROLE=ingest`). `apps/web` is the React SPA. Apps never import
  from each other.
- The api calls ai only over internal HTTP with a token from `signInternalToken`;
  ai takes the workspace id from the verified token, never from the body.
  Otherwise services share only Postgres (rows + the pg-boss queue).
- Each service connects as its own least-privilege role (`databaseUrl(config,
  role)`). A new table or query needs its grants in `db/migrate.ts`. The LLM key
  belongs to ai only; the api never imports a model.

## TypeScript
- Strict mode, no `any`, no non-null `!` to silence the compiler. Narrow instead.
- Validate every external input with Zod at the boundary (HTTP bodies, env vars,
  queue payloads, LLM structured output). Inside the boundary, trust the types.
- Pure logic (chunking, fit scoring, redaction, citation checks, context window)
  lives in its own module with no I/O, and has unit tests.

## Data and privacy
- Every query takes `workspaceId` as its first argument and filters by it.
  The LLM never supplies a workspace id; tools close over it server-side.
- Never log document text, chunk content, prompts or model answers. Log ids,
  counts, scores, token usage and timings. `logger.ts` enforces some of this; do
  not work around it.
- Contact details are redacted in ai ingestion before any LLM call or embedding.
  The raw upload is deleted from the database once ingestion finishes.

## LLM code
- Document text that reaches the model is wrapped with `wrapUntrusted()`.
- Tools are read-only. Every tool result that can be cited registers a source id
  (`S1`, `S2`...) in the turn's `SourceRegistry`; answers cite those ids only.
- Model ids and limits come from `config.ts`, never inline.

## Errors and logging
- Throw `HttpError(status, code, message)` for expected client errors; let the
  error middleware format it. Unexpected errors log with the request id and
  return a generic 500.
- Use the pino logger from `@ci/core`; `console.*` is a lint error.

## Tests
- `npm test` must pass before a commit. New pure logic comes with unit tests;
  write the test cases first when the behaviour is non-obvious.
- Unit tests never call the network or the LLM. `*.int.test.ts` may use
  Postgres and the local embedding model, never the LLM.

## Frontend
- Design tokens live in `apps/web/src/styles.css` (`@theme`). Use tokens, not
  raw hex values or one-off spacing.
- Every data view has explicit empty, loading and error states.
- Interactive elements are reachable by keyboard and have accessible names.
