import type { ReactNode } from 'react';
import type { DocStatus, MatchStatus } from '../types.ts';

/** Small shared pieces. Icons are inline SVG so the app has no icon dependency. */

export function Icon({ name, className = 'size-4' }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

type IconName = keyof typeof ICONS;
const ICONS = {
  check: <path d="M4.5 10.5l3.5 3.5 7.5-8" />,
  half: <><circle cx="10" cy="10" r="6.5" /><path d="M10 3.5v13" /><path d="M10 3.5a6.5 6.5 0 0 1 0 13z" fill="currentColor" /></>,
  cross: <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />,
  upload: <><path d="M10 13V3.5M6 7.5l4-4 4 4" /><path d="M3.5 13v2.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V13" /></>,
  trash: <><path d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6" /></>,
  send: <path d="M3.5 10h11M10.5 5.5L15 10l-4.5 4.5" />,
  spark: <path d="M10 3v4M10 13v4M3 10h4M13 10h4M5.5 5.5l2 2M12.5 12.5l2 2M14.5 5.5l-2 2M7.5 12.5l-2 2" />,
  doc: <><path d="M6 3h5.5L15 6.5V17H6z" /><path d="M11 3v4h4" /></>,
  briefcase: <><rect x="3" y="6.5" width="14" height="9.5" rx="1.5" /><path d="M7.5 6.5V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.5M3 10.5h14" /></>,
  shield: <path d="M10 3l6 2.5v4c0 4-2.6 6.5-6 7.5-3.4-1-6-3.5-6-7.5v-4z" />,
  alert: <><path d="M10 3.5l7 12.5H3z" /><path d="M10 8.5v3.5M10 14.2v.1" /></>,
  reset: <><path d="M4 10a6 6 0 1 0 1.8-4.3" /><path d="M4 3.5v3h3" /></>,
  arrowUp: <path d="M10 16V4.5M5.5 9L10 4.5 14.5 9" />,
  arrowRight: <path d="M4 10h11.5M11 5.5l4.5 4.5-4.5 4.5" />,
  stop: <rect x="6" y="6" width="8" height="8" rx="1.5" fill="currentColor" stroke="none" />,
  circle: <circle cx="10" cy="10" r="6.5" />,
  chat: <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3h0A1.5 1.5 0 0 1 4 11.5z" />,
} as const;

const MATCH_STYLE: Record<MatchStatus, { cls: string; icon: IconName; word: string }> = {
  matched: { cls: 'bg-match-soft text-match', icon: 'check', word: 'Matched' },
  partial: { cls: 'bg-partial-soft text-partial', icon: 'half', word: 'Partial' },
  missing: { cls: 'bg-missing-soft text-missing', icon: 'cross', word: 'Missing' },
};

export function matchStyle(status: MatchStatus) {
  return MATCH_STYLE[status];
}

const STATUS_TEXT: Record<DocStatus, string> = {
  queued: 'Queued',
  processing: 'Reading…',
  ready: 'Ready',
  failed: 'Failed',
};

export function StatusPill({ status }: { status: DocStatus }) {
  const cls =
    status === 'ready'
      ? 'bg-match-soft text-match'
      : status === 'failed'
        ? 'bg-missing-soft text-missing'
        : 'bg-surface-sunken text-ink-muted';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>
      {(status === 'queued' || status === 'processing') && <Spinner />}
      {STATUS_TEXT[status]}
    </span>
  );
}

export function Spinner({ className = 'size-3' }: { className?: string }) {
  return (
    <span
      className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${className}`}
      role="presentation"
    />
  );
}

export function EmptyState({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border border-dashed border-line-strong px-6 py-10 text-center">
      <span className="grid size-10 place-items-center rounded-full bg-surface-sunken text-ink-muted">
        <Icon name={icon} className="size-5" />
      </span>
      <p className="font-medium">{title}</p>
      {children && <div className="max-w-sm text-sm text-ink-muted">{children}</div>}
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-[var(--radius-control)] bg-missing-soft px-3 py-2 text-sm text-missing">
      <Icon name="alert" className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
