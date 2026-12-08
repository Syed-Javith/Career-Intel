import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { parseBlocks } from '../markdown.ts';
import type { ChatMessage, Source } from '../types.ts';
import { Icon, Spinner } from './ui.tsx';

const MAX_CHARS = 2000;
/** Show the character count only when it starts to matter. */
const COUNT_FROM = 1600;
/** Pixels from the bottom within which new text keeps the view pinned to the latest message. */
const STICK_THRESHOLD = 80;

interface Props {
  messages: ChatMessage[];
  loaded: boolean;
  busy: boolean;
  readiness: { resume: boolean; jobs: number };
  suggestions: string[];
  onSend: (text: string) => void;
  onStop: () => void;
  onRetry: () => void;
  onAddDocuments: () => void;
}

export function ChatPanel({ messages, loaded, busy, readiness, suggestions, onSend, onStop, onRetry, onAddDocuments }: Props) {
  const canChat = readiness.resume && readiness.jobs > 0;
  const [draft, setDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickRef = useRef(true);
  const hintId = useId();

  // Follow the answer as it streams, but only if the reader is already at the
  // bottom: scrolling up to reread something should not be undone by each word.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // The panel can mount hidden (another tab is open) or change size; when it
  // becomes visible or resizes, keep the latest message in view.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (stickRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function onScroll() {
    const el = scrollRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD;
  }

  function send(text: string) {
    if (!text.trim() || busy || !canChat) return;
    stickRef.current = true;
    onSend(text);
    setDraft('');
    inputRef.current?.focus();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    send(draft);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // isComposing: Enter confirms an IME candidate (Chinese, Japanese...), it must not send.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(draft);
    }
  }

  const last = messages.at(-1);
  const announcement = !last || last.role !== 'assistant'
    ? ''
    : last.pending
      ? 'The assistant is answering.'
      : last.error
        ? `The answer failed: ${last.error}`
        : last.stopped
          ? 'Answer stopped.'
          : 'Answer ready.';

  return (
    <section aria-labelledby="chat-heading" className="card flex h-full min-h-[32rem] flex-col overflow-hidden">
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
          <Icon name="chat" />
        </span>
        <div className="min-w-0">
          <h2 id="chat-heading" className="font-semibold leading-tight">Ask about your fit</h2>
          <p className="truncate text-xs text-ink-muted">Answers come from your documents, with sources you can open.</p>
        </div>
      </header>

      <div
        ref={scrollRef}
        onScroll={onScroll}
        role="log"
        aria-label="Conversation"
        aria-busy={busy}
        className="relative flex-1 overflow-y-auto px-4 py-5"
      >
        {!loaded ? (
          <ConversationSkeleton />
        ) : messages.length === 0 ? (
          canChat ? (
            <Welcome suggestions={suggestions} onPick={send} />
          ) : (
            <NotReady readiness={readiness} onAddDocuments={onAddDocuments} />
          )
        ) : (
          <div className="space-y-5">
            {messages.map((m) =>
              m.role === 'user' ? (
                <Fragment key={m.id}>
                  <UserBubble text={m.content} />
                  {m === last && !busy && (
                    <div className="flex flex-wrap items-center justify-end gap-x-2 text-xs text-ink-muted">
                      <Icon name="alert" className="size-3.5 text-partial" />
                      <span>This question has no answer. The last attempt may have failed.</span>
                      <button type="button" onClick={onRetry} className="btn-ghost px-2 py-1 text-xs text-accent hover:text-accent">
                        <Icon name="reset" className="size-3.5" /> Ask again
                      </button>
                    </div>
                  )}
                </Fragment>
              ) : (
                <AssistantMessage key={m.id} message={m} onRetry={m === last ? onRetry : undefined} />
              ),
            )}
          </div>
        )}
      </div>
      {/* One announcement per answer, instead of the screen reader reading every streamed word. */}
      <p className="sr-only" aria-live="polite">{announcement}</p>

      <form onSubmit={submit} className="border-t border-line bg-surface p-3">
        <Composer
          ref={inputRef}
          value={draft}
          onChange={setDraft}
          onKeyDown={onKeyDown}
          busy={busy}
          canChat={canChat}
          hintId={hintId}
          onStop={onStop}
        />
      </form>
    </section>
  );
}

interface ComposerProps {
  ref: Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (v: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  busy: boolean;
  canChat: boolean;
  hintId: string;
  onStop: () => void;
}

/** One box: the text grows with the question (up to ~8 lines), the action sits inside it. */
function Composer({ ref, value, onChange, onKeyDown, busy, canChat, hintId, onStop }: ComposerProps) {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
  }, [value]);

  function setRefs(el: HTMLTextAreaElement | null) {
    localRef.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  }

  const count = value.length;
  const nearLimit = count >= COUNT_FROM;

  return (
    <div>
      <label htmlFor="chat-input" className="sr-only">Ask a question about your fit</label>
      <div
        className={`flex items-end gap-2 rounded-[var(--radius-card)] border bg-surface p-1.5 pl-3.5 transition-[border-color,box-shadow] ${
          canChat
            ? 'border-line-strong focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/15'
            : 'border-line bg-surface-sunken'
        }`}
      >
        <textarea
          ref={setRefs}
          id="chat-input"
          rows={1}
          className="max-h-48 min-h-9 flex-1 resize-none bg-transparent py-2 text-sm leading-5 placeholder:text-ink-faint focus:outline-none disabled:cursor-not-allowed"
          placeholder={canChat ? 'Ask about a job, a skill gap or interview prep…' : 'Add a resume and a job to start'}
          value={value}
          disabled={!canChat}
          maxLength={MAX_CHARS}
          aria-describedby={hintId}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            className="btn grid size-9 shrink-0 place-items-center rounded-[var(--radius-control)] border border-line-strong p-0 text-ink hover:bg-surface-sunken"
            aria-label="Stop answering"
            title="Stop answering"
          >
            <Icon name="stop" />
          </button>
        ) : (
          <button
            type="submit"
            className="btn-primary size-9 shrink-0 p-0"
            disabled={!canChat || !value.trim()}
            aria-label="Send question"
            title="Send (Enter)"
          >
            <Icon name="arrowUp" />
          </button>
        )}
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-3 px-1 text-[0.7rem] text-ink-faint">
        <p id={hintId}>
          {busy ? (
            <span className="inline-flex items-center gap-1.5"><Spinner className="size-2.5" /> Answering… you can stop at any time</span>
          ) : !canChat ? (
            'Chat unlocks when a resume and a job are ready'
          ) : (
            // Keyboard shortcuts mean nothing on a touchscreen.
            <span className="pointer-coarse:hidden">
              <Kbd>Enter</Kbd> to send · <Kbd>Shift</Kbd> + <Kbd>Enter</Kbd> for a new line
            </span>
          )}
        </p>
        {nearLimit && (
          <span aria-live="polite" className={count >= MAX_CHARS ? 'font-medium text-missing' : 'text-partial'}>
            {count} / {MAX_CHARS}
          </span>
        )}
      </div>
    </div>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-surface-sunken px-1 font-sans text-[0.65rem] text-ink-muted">{children}</kbd>;
}

function Welcome({ suggestions, onPick }: { suggestions: string[]; onPick: (s: string) => void }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center pt-4 text-center">
      <span className="grid size-11 place-items-center rounded-2xl bg-accent text-on-accent shadow-[var(--shadow-card)]">
        <Icon name="spark" className="size-5" />
      </span>
      <h3 className="mt-3 font-semibold">What would you like to know?</h3>
      <p className="mt-1 text-sm text-ink-muted">
        Ask about skill gaps, how your experience lines up, or how to prepare. Every claim links back to your resume or a posting.
      </p>
      <p className="eyebrow mt-6 self-start">Try asking</p>
      <ul className="mt-2 w-full space-y-2 text-left">
        {suggestions.map((s) => (
          <li key={s}>
            <button
              type="button"
              onClick={() => onPick(s)}
              className="group flex w-full items-center gap-3 text-left rounded-[var(--radius-control)] border border-line bg-surface px-3 py-2.5 text-sm transition-colors hover:border-accent hover:bg-accent-soft"
            >
              <span className="flex-1">{s}</span>
              <Icon name="arrowRight" className="size-4 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NotReady({ readiness, onAddDocuments }: { readiness: Props['readiness']; onAddDocuments: () => void }) {
  const steps = [
    { done: readiness.resume, label: 'Add your resume' },
    { done: readiness.jobs > 0, label: 'Add at least one job posting' },
  ];
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center pt-6 text-center">
      <span className="grid size-11 place-items-center rounded-2xl bg-surface-sunken text-ink-muted">
        <Icon name="chat" className="size-5" />
      </span>
      <h3 className="mt-3 font-semibold">Chat opens once your documents are in</h3>
      <p className="mt-1 text-sm text-ink-muted">The assistant only answers from what you add, so it needs both sides of the comparison.</p>
      <ul className="mt-5 w-full space-y-2 text-left text-sm" aria-label="Before you can chat">
        {steps.map((s) => (
          <li key={s.label} className="flex items-center gap-2.5 rounded-[var(--radius-control)] border border-line px-3 py-2">
            <span className={`grid size-5 place-items-center rounded-full ${s.done ? 'bg-match-soft text-match' : 'text-ink-faint'}`}>
              <Icon name={s.done ? 'check' : 'circle'} className="size-3.5" />
            </span>
            <span className={s.done ? 'text-ink-muted line-through decoration-ink-faint' : ''}>{s.label}</span>
            <span className="sr-only">{s.done ? '(done)' : '(to do)'}</span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn-primary mt-5" onClick={onAddDocuments}>
        <Icon name="doc" /> Go to documents
      </button>
    </div>
  );
}

function ConversationSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="ml-auto h-9 w-2/3 animate-pulse rounded-2xl bg-surface-sunken" />
      <div className="space-y-2">
        <div className="h-3 w-5/6 animate-pulse rounded bg-surface-sunken" />
        <div className="h-3 w-4/6 animate-pulse rounded bg-surface-sunken" />
        <div className="h-3 w-3/6 animate-pulse rounded bg-surface-sunken" />
      </div>
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-sm text-on-accent">
        <span className="sr-only">You: </span>
        {text}
      </p>
    </div>
  );
}

function AssistantMessage({ message, onRetry }: { message: ChatMessage; onRetry?: () => void }) {
  const [open, setOpen] = useState<Source | null>(null);
  const sources = new Map((message.meta?.sources ?? []).map((s) => [s.id, s]));
  const meta = message.meta;
  const waiting = message.pending && !message.content;

  return (
    <div className="flex gap-2.5">
      <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-accent" aria-hidden="true">
        <Icon name="spark" className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <span className="sr-only">Assistant: </span>
        {message.content && (
          <div className="space-y-2 text-sm leading-relaxed">
            <Markdown text={message.content} sources={sources} onCite={setOpen} streaming={message.pending === true} />
          </div>
        )}
        {(message.activity || waiting) && (
          <p className="inline-flex items-center gap-2 rounded-full bg-surface-sunken px-2.5 py-1 text-xs text-ink-muted">
            <Spinner className="size-2.5" /> {message.activity ?? 'Thinking'}…
          </p>
        )}
        {message.stopped && <p className="text-xs italic text-ink-faint">Stopped.</p>}
        {message.error && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-[var(--radius-control)] bg-missing-soft px-3 py-2 text-sm text-missing">
            <Icon name="alert" className="size-4 shrink-0" />
            <span className="flex-1">{message.error}</span>
            {onRetry && (
              <button type="button" onClick={onRetry} className="btn-ghost px-2 py-1 text-xs text-missing hover:bg-surface hover:text-missing">
                <Icon name="reset" className="size-3.5" /> Try again
              </button>
            )}
          </div>
        )}
        {message.stopped && onRetry && !message.error && (
          <button type="button" onClick={onRetry} className="btn-ghost px-2 py-1 text-xs">
            <Icon name="reset" className="size-3.5" /> Ask again
          </button>
        )}

        {open && (
          <figure className="rounded-[var(--radius-control)] border border-line bg-surface-sunken p-3 text-xs">
            <figcaption className="mb-1 flex items-center justify-between font-semibold">
              <span>
                [{open.id}] {open.label}
                {open.score !== undefined && <span className="ml-2 font-normal text-ink-faint">relevance {open.score.toFixed(2)}</span>}
              </span>
              <button type="button" className="text-ink-muted hover:text-ink" onClick={() => setOpen(null)} aria-label="Close source">
                <Icon name="cross" className="size-3.5" />
              </button>
            </figcaption>
            <blockquote className="max-h-48 overflow-y-auto whitespace-pre-wrap text-ink-muted">{open.snippet}</blockquote>
          </figure>
        )}

        {meta && !meta.refused && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {!meta.verified && (
              <span className="inline-flex items-center gap-1 rounded-full bg-partial-soft px-2 py-0.5 font-medium text-partial" title="This answer does not cite your documents. Treat it as general advice.">
                <Icon name="alert" className="size-3" /> Unverified
              </span>
            )}
            <TracePanel meta={meta} />
          </div>
        )}
      </div>
    </div>
  );
}

/** What the assistant did to produce the answer. Same data as the server logs, minus text. */
function TracePanel({ meta }: { meta: NonNullable<ChatMessage['meta']> }) {
  return (
    <details className="group text-ink-faint">
      <summary className="cursor-pointer select-none list-none hover:text-ink-muted">
        {meta.trace.length} tool call{meta.trace.length === 1 ? '' : 's'} · {(meta.ms / 1000).toFixed(1)}s{meta.usage.costUsd === null ? '' : ` · $${meta.usage.costUsd.toFixed(4)}`}
        <span className="ml-1 group-open:hidden">▸</span>
        <span className="ml-1 hidden group-open:inline">▾</span>
      </summary>
      <ol className="mt-2 space-y-1 rounded-[var(--radius-control)] bg-surface-sunken p-2.5 font-mono">
        {meta.trace.map((t, i) => (
          <li key={i}>
            {t.tool}({formatInput(t.input)}) · {t.ms}ms
            {t.sources.length > 0 && ` → ${t.sources.join(', ')}`}
            {t.hits && t.hits.length > 0 && ` · scores ${t.hits.map((h) => h.score.toFixed(2)).join(' ')}`}
            {t.error && <span className="text-missing"> · error: {t.error}</span>}
          </li>
        ))}
        <li className="pt-1 text-ink-faint">
          tokens in {meta.usage.inputTokens} / out {meta.usage.outputTokens}
        </li>
      </ol>
    </details>
  );
}

function formatInput(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  return Object.entries(input)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join(', ');
}

/**
 * Renders the answer from parseBlocks() (headings, paragraphs, lists), with
 * **bold** and [S1] citations as chips. It builds React elements, never HTML
 * strings, so model output cannot inject markup.
 */
function Markdown({ text, sources, onCite, streaming }: { text: string; sources: Map<string, Source>; onCite: (s: Source) => void; streaming: boolean }) {
  return (
    <>
      {parseBlocks(text).map((block, i) => {
        if (block.type === 'heading') {
          return (
            <h4 key={i} className="pt-1 text-sm font-semibold text-ink first:pt-0">
              {inline(block.text, sources, onCite, streaming)}
            </h4>
          );
        }
        if (block.type === 'list') {
          const List = block.ordered ? 'ol' : 'ul';
          return (
            <List
              key={i}
              start={block.ordered && block.start !== 1 ? block.start : undefined}
              className={`space-y-1.5 pl-5 marker:text-ink-faint ${block.ordered ? 'list-decimal marker:font-semibold' : 'list-disc'}`}
            >
              {block.items.map((item, j) => (
                <li key={j} className="pl-0.5">
                  {inline(item.text, sources, onCite, streaming)}
                  {item.children.length > 0 && (
                    <ul className="mt-1 space-y-1 border-l-2 border-line pl-3">
                      {item.children.map((child, k) => (
                        <li key={k} className="text-ink-muted">{inline(child, sources, onCite, streaming)}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </List>
          );
        }
        return (
          <p key={i} className="whitespace-pre-wrap">
            {inline(block.text, sources, onCite, streaming)}
          </p>
        );
      })}
    </>
  );
}

function inline(text: string, sources: Map<string, Source>, onCite: (s: Source) => void, streaming: boolean): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[S\d+(?:\s*,\s*S\d+)*\])/g);
  return parts.map((part, i) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i}>{inline(part.slice(2, -2), sources, onCite, streaming)}</strong>;
    if (/^\*[^*\s][^*]*\*$/.test(part)) return <em key={i}>{inline(part.slice(1, -1), sources, onCite, streaming)}</em>;
    const cite = /^\[(S\d+(?:\s*,\s*S\d+)*)\]$/.exec(part);
    if (cite?.[1]) {
      const ids = cite[1].split(',').map((s) => s.trim());
      return (
        <span key={i} className="whitespace-nowrap">
          {ids.map((id) => {
            const source = sources.get(id);
            // While streaming, sources are not known yet: show a neutral marker.
            return source ? (
              <button key={id} type="button" onClick={() => onCite(source)} title={source.label} className="mx-0.5 rounded bg-accent-soft px-1 py-px align-baseline text-[0.7rem] font-semibold text-accent hover:bg-accent hover:text-on-accent">
                {id}
              </button>
            ) : streaming ? (
              <span key={id} className="mx-0.5 rounded bg-surface-sunken px-1 text-[0.7rem] text-ink-faint">{id}</span>
            ) : null;
          })}
        </span>
      );
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}
