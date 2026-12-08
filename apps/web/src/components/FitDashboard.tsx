import type { JobFit, MatchStatus, RequirementMatch } from '../types.ts';
import { EmptyState, ErrorNote, Icon, matchStyle, Spinner } from './ui.tsx';

interface Props {
  state: { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: { fits: JobFit[]; resumeReady: boolean } };
  pendingJobs: number;
  onAsk: (question: string) => void;
}

export function FitDashboard({ state, pendingJobs, onAsk }: Props) {
  return (
    <section aria-labelledby="fit-heading" className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between">
        <h2 id="fit-heading" className="text-lg font-semibold">Fit overview</h2>
        {pendingJobs > 0 && (
          <span className="flex items-center gap-2 text-xs text-ink-muted">
            <Spinner /> {pendingJobs} job{pendingJobs > 1 ? 's' : ''} still being read
          </span>
        )}
      </div>

      {state.status === 'loading' && (
        <div className="grid gap-4" aria-busy="true">
          {[0, 1].map((i) => (
            <div key={i} className="card h-48 animate-pulse bg-surface-sunken" />
          ))}
        </div>
      )}
      {state.status === 'error' && <ErrorNote>{state.message}</ErrorNote>}
      {state.status === 'ready' && !state.data.resumeReady && (
        <EmptyState icon="doc" title="Start with your resume">
          Upload or paste your resume, then add the job postings you are considering. Each job gets a fit score and a skill-by-skill breakdown here.
        </EmptyState>
      )}
      {state.status === 'ready' && state.data.resumeReady && state.data.fits.length === 0 && (
        <EmptyState icon="briefcase" title="Add a job posting">
          Paste a posting on the left. You will see which requirements your resume covers, which are partly there, and which are missing.
        </EmptyState>
      )}
      {state.status === 'ready' &&
        state.data.fits.map((fit) => <JobFitCard key={fit.documentId} fit={fit} onAsk={onAsk} />)}
    </section>
  );
}

function JobFitCard({ fit: job, onAsk }: { fit: JobFit; onAsk: (q: string) => void }) {
  const { fit } = job;
  const order: MatchStatus[] = ['missing', 'partial', 'matched'];
  const sorted = [...fit.requirements].sort(
    (a, b) =>
      order.indexOf(a.status) - order.indexOf(b.status) ||
      (a.importance === b.importance ? 0 : a.importance === 'required' ? -1 : 1),
  );
  const exp = fit.experience;

  return (
    <article className="card p-5" aria-labelledby={`job-${job.documentId}`}>
      <header className="flex items-start gap-4">
        <ScoreRing score={fit.score} />
        <div className="min-w-0 flex-1">
          <p className="eyebrow">{job.label}</p>
          <h3 id={`job-${job.documentId}`} className="truncate text-base font-semibold">{job.title}</h3>
          {job.company && <p className="truncate text-sm text-ink-muted">{job.company}</p>}
          <p className="mt-1.5 text-xs text-ink-muted">
            <span className="text-match">{fit.counts.matched} matched</span> ·{' '}
            <span className="text-partial">{fit.counts.partial} partial</span> ·{' '}
            <span className="text-missing">{fit.counts.missing} missing</span>
            {exp.required !== null && (
              <>
                {' '}· {exp.candidate ?? '?'} of {exp.required}+ years{' '}
                {exp.meets === false && <span className="text-missing">(short)</span>}
              </>
            )}
          </p>
        </div>
      </header>

      <ul className="mt-4 flex flex-wrap gap-1.5" aria-label={`Requirements for ${job.label}`}>
        {sorted.map((r) => (
          <li key={`${r.skill}-${r.detail}`}>
            <SkillChip req={r} jobLabel={job.label} onAsk={onAsk} />
          </li>
        ))}
      </ul>

      <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
        <button type="button" className="btn-ghost -ml-2 text-xs" onClick={() => onAsk(`What am I missing for ${job.label}, and what should I do about it?`)}>
          <Icon name="spark" /> Explain my gaps
        </button>
        <button type="button" className="btn-ghost text-xs" onClick={() => onAsk(`Prepare me for an interview for ${job.label}. What will they likely ask, given my background?`)}>
          <Icon name="spark" /> Interview prep
        </button>
      </div>
    </article>
  );
}

function SkillChip({ req, jobLabel, onAsk }: { req: RequirementMatch; jobLabel: string; onAsk: (q: string) => void }) {
  const style = matchStyle(req.status);
  const tooltip =
    req.status === 'missing'
      ? `${req.detail}. Not found in your resume. Click to ask how to close this gap.`
      : `${req.detail}. ${style.word}${req.resumeSkill ? ` via "${req.resumeSkill}"` : ''}${req.evidence ? `: ${req.evidence}` : ''}`;
  const question =
    req.status === 'matched'
      ? `How should I present my ${req.skill} experience for ${jobLabel}?`
      : `${jobLabel} asks for ${req.skill}. Do I have anything related, and how could I close this gap?`;

  return (
    <button
      type="button"
      title={tooltip}
      onClick={() => onAsk(question)}
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition hover:brightness-95 ${style.cls} ${req.importance === 'preferred' ? 'opacity-80' : ''}`}
    >
      <Icon name={style.icon} className="size-3.5" />
      <span>{req.skill}</span>
      {req.importance === 'preferred' && <span className="font-normal opacity-75">(nice to have)</span>}
      <span className="sr-only">: {style.word}</span>
    </button>
  );
}

function ScoreRing({ score }: { score: number }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const color = score >= 70 ? 'var(--color-match)' : score >= 45 ? 'var(--color-partial)' : 'var(--color-missing)';
  return (
    <div className="relative grid size-14 shrink-0 place-items-center" role="img" aria-label={`Fit score ${score} out of 100`}>
      <svg viewBox="0 0 56 56" className="absolute inset-0 -rotate-90">
        <circle cx="28" cy="28" r={r} fill="none" stroke="var(--color-surface-sunken)" strokeWidth="6" />
        <circle cx="28" cy="28" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} />
      </svg>
      <span className="text-sm font-semibold tabular-nums">{score}</span>
    </div>
  );
}
