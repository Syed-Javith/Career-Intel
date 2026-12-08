# Career Intel

Upload your resume, paste in the job postings you're looking at, and Career Intel shows how well you fit each one and what you're missing. You can ask it things like "What skills am I missing for Job #2?", and every answer links to the passage it came from.

![Career Intel: the resume and job postings, a fit score with skill chips for each job, and a cited answer in the chat](docs/screenshots/overview.png)

<table>
  <tr>
    <td width="58%" valign="top">
      <img src="docs/screenshots/chat-sources.png" alt="A chat answer with source chips; source S1 is open, and the trace lists the tool calls, retrieval scores and token counts">
      <br><sub>Click a source to read the passage. The trace shows the tool calls, scores and tokens.</sub>
    </td>
    <td valign="top">
      <img src="docs/screenshots/mobile-fit.png" alt="The fit overview on a phone, with Documents, Fit and Chat as tabs">
      <br><sub>On a phone the panels become tabs.</sub>
    </td>
  </tr>
</table>

## Setup

You need Docker, Node 22.18+ and a [Gemini API key](https://aistudio.google.com/apikey). The free tier is enough.

```bash
cp .env.example .env    # add GOOGLE_GENERATIVE_AI_API_KEY
npm run setup
docker compose up --build
```

Then open http://localhost:5173.

## Architecture

```mermaid
flowchart LR
    browser([Browser]) --> web["web<br/>nginx + React SPA"]
    web -->|"/api"| api["api<br/>validation, rate limits, uploads"]
    api -->|"HTTP/SSE + signed token"| ai["ai<br/>chat, fit scoring"]
    api -->|"rows, enqueue job"| db[("Postgres 17 + pgvector<br/>pg-boss queue")]
    ai -->|"read chunks, store answers"| db
    ingest["ai-ingest<br/>parse, redact, extract, chunk, embed"] -->|"claim job, store chunks"| db
    ai --> llm(["Gemini"])
    ingest --> llm
```

The browser only talks to the api, which validates input, rate-limits, stores uploads and queues ingestion. It has no LLM key. All model work lives in `apps/ai`, which runs as two processes from one image: `ai` serves chat and fit over internal HTTP, and `ai-ingest` works through the queue. They scale separately, and if the model ever moves in-house, this is the only service that changes.

When you upload a document, the api saves it and queues a job. ai-ingest pulls the text out of the PDF (scanned PDFs are rejected, there's no OCR), redacts contact details and the candidate's name, and has the LLM extract a typed profile or job at temperature 0. Then it splits the text by section, embeds the chunks locally with bge-small, stores them and deletes the raw upload.

When you ask a question, the api relays it to ai and streams the answer back over SSE. The model gets four read-only tools, `getProfile`, `getJob`, `compareFit` and `searchChunks`, and every tool result gets a source id (S1, S2, ...). When the answer finishes, citations the tools never returned are stripped, and an answer with no valid citation is marked Unverified. The system prompt always carries a short summary of the workspace, so "Job #2" still resolves however long the chat gets, and older history is trimmed to a token budget.

For security between services, the api signs a 60-second Ed25519 JWT for each call to ai, and ai takes the workspace id only from that token. Only web publishes a port. The internal networks have no route out, and of the backend services only ai and ai-ingest can reach the internet. Each service logs in to Postgres with its own role and only the grants it needs. `npm run setup` generates the passwords and keys, and each container gets only its own. TLS between services and key rotation aren't done yet.

## RAG and LLM approach

| | Looked at | Picked |
|---|---|---|
| LLM | Claude, GPT, Gemini, Ollama | Gemini 2.5 Flash for chat, 3.5 Flash-Lite for extraction. `LLM_PROVIDER=anthropic` switches to Claude. |
| Embeddings | Voyage, OpenAI, Gemini, local | bge-small-en-v1.5 through transformers.js, running locally |
| Vector store | pgvector, Pinecone, Qdrant, sqlite-vec | pgvector, so rows and vectors live in one Postgres |
| Framework | Vercel AI SDK, LangChain.js, LlamaIndex.TS | Vercel AI SDK: a thin layer with typed structured output that works with any provider |
| Queue | BullMQ, SQS, pg-boss | pg-boss, on the same Postgres |
| Retrieval | plain RAG, full context, extraction plus RAG | extraction plus RAG, behind tool calls |

A resume and ten postings come to 5k to 15k tokens, which fits in context easily. I wanted "what am I missing?" to give the same answer every time, so the gap list comes from comparing extracted skills in code, and retrieval supplies the evidence and the wording. Tool calls let the model fetch only what a question needs, and they leave a trace I can show under each answer. I used local embeddings so you only need one API key and resume text doesn't go to a second provider.

Chunks follow the document's own sections (Requirements, Experience and so on) instead of fixed-size windows, and long sections split at paragraph breaks. The section name becomes the citation label.

### Skill matching

`compareFit` matches canonical names first (JS is JavaScript, k8s is Kubernetes) and falls back to embedding similarity. Before picking thresholds I measured bge-small on some pairs with `scripts/calibrate-skills.ts`:

| Pair | Should be | Cosine |
|---|---|---|
| PostgreSQL ~ Postgres database | same | 0.921 |
| Continuous Integration ~ CI/CD pipelines | same | 0.734 |
| PostgreSQL ~ MySQL | related | 0.842 |
| Java ~ JavaScript | different | 0.834 |
| React ~ Kubernetes | different | 0.558 |

Synonyms and false friends overlap, so the bar is high: 0.90 for a match and 0.85 for partial. Aliases cover the synonyms embeddings miss, and a one-way table handles implications, so PostgreSQL counts as SQL and never the other way round. A false match is worse than a missed one because it hides a real gap, so the prompt tells the model to check `searchChunks` before saying a skill is missing.

### Retrieval quality

[`test/retrieval.int.test.ts`](test/retrieval.int.test.ts) runs the fixtures through the real chunker, embedder and pgvector and checks that each query lands on the right section. Relevant hits scored 0.63 to 0.81 and an off-topic question 0.46, so search drops anything under 0.5 and off-topic questions have nothing to cite. With four documents it's only a smoke test.

### Guardrails

- Input: Zod on every request, PDFs up to 5 MB checked by magic bytes, length caps, at most 10 jobs.
- Isolation: every query filters by workspace, and the tools never take a workspace id as an argument.
- Rate limits: 20 chat turns a minute per workspace, kept in memory. Nothing stops someone creating many workspaces; that belongs at the gateway.
- PII: regexes for emails, phone numbers, profile URLs and addresses, plus the name on the first line, before anything reaches the LLM or the database. Names elsewhere get through; NER would catch them.
- Prompt injection: document text is wrapped in `<document>` tags and treated as data, and the tools are read-only. A model can still be fooled. [`fixtures/job-3-data-injection.txt`](fixtures/job-3-data-injection.txt) has an attempt to try.
- Grounding: citations are required, made-up ids are stripped and uncited answers are flagged. It can't tell whether a real source supports the claim.
- Scope: off-topic questions get a fixed refusal.
- Cost: output token and step limits, and closing the tab aborts the model call.
- Logs: no document text, prompts or answers, only ids, scores, timings and token counts.

### Observability

Each request and each chat turn logs one JSON line with the tools called, timings, chunk scores, tokens and cost. The request id travels from the api to ai and onto the queue, so lines from different services join up. The trace under each answer shows the same data.

## Productionising on AWS

- api, ai and ai-ingest as separate ECS Fargate services, scaling on requests, open streams and queue depth.
- RDS Postgres with pgvector, Multi-AZ. pg-boss is fine for a while; SQS once ingestion outgrows it.
- The SPA on S3 and CloudFront, the api behind an ALB with a longer idle timeout for SSE.
- Secrets Manager with per-service access, IAM auth for the database, private subnets, and security groups that only allow web to api to ai.
- Uploads in S3 with KMS instead of a database column.
- Bedrock or a self-hosted model if data has to stay in the account. Only the ai service changes.
- Cognito for login, CloudWatch and OpenTelemetry for logs, metrics and traces, budget alarms on LLM spend, and CI that tests, scans and deploys the images.

## Technical decisions

- React with Vite and Express instead of Next.js. I wanted a clear line between client and server so the backend could split into services.
- Gaps come from extraction and a comparison in code; RAG is for evidence. The model picks its tools per question.
- All model work in one ai service, so it scales on its own and is the one place to change for an in-house model.
- Signed short-lived tokens between api and ai. ai only holds the public key, so a compromised ai container can't mint tokens. mTLS felt like too much setup for compose.
- One database role per service, and each container gets only its own secrets.
- Local embeddings: one API key for whoever runs it, and nothing else to pay for.
- Match thresholds from measurement, and matching gaps fixed with aliases and rules instead of more prompt text.
- Anonymous workspaces instead of login, to spend the time on the AI side.
- The containers run TypeScript with `tsx` instead of a build step. Simpler, but the image is 1.9 GB.

## Engineering standards

Followed: strict TypeScript with no `any`, Zod at every boundary, pure logic in its own modules with unit tests (122 of them), one integration test with real embeddings and pgvector but no LLM, plain SQL migrations, structured logs with no document text, and a [`CLAUDE.md`](CLAUDE.md) with the rules for AI assistants.

Skipped: browser end-to-end tests, API route tests against a test database, an answer-quality eval set and CI. The web app's API types are written by hand.

## How I used AI tools

I built this with Claude Code. Before any code, I had it interview me about the design one decision at a time, and I overrode several of its suggestions: no Next.js, no Rust service, free local embeddings, ingestion in its own service. It wrote up a plan, I commented on specific lines, and it built from that.

`CLAUDE.md` holds the project rules (strict types, Zod at the edges, a workspace id on every query, no text in logs, tests for pure logic), so every session starts from the same place. For libraries that changed recently, like AI SDK v7, pg-boss 12 and Tailwind 4, I had it read the installed types instead of going from memory. Once the first version worked, I went back over the design and pushed on the guardrails, where the AI code lived and security between services. The separate ai service, the signed tokens and the per-service database roles came out of that.

Do:
- Settle the design yourself, then hand over a written plan.
- Put the rules in `CLAUDE.md`, where every session sees them.
- Run the app after the tests pass.
- Check generated code against the real library types.

Don't:
- Trust the model's memory of an API.
- Let it commit or push without asking.
- Paste keys into the chat. They go in `.env` by hand.

## What I'd do next

- An eval set of 20 to 30 questions with expected facts, scored by an LLM judge in CI.
- NER for PII redaction.
- Playwright tests and a CI pipeline.
- Login, uploads in S3 and retention settings.
- TLS between services and key rotation.
- OCR and DOCX uploads.
- Web app API types generated from the Zod schemas.
- Smaller images with a real build step.
