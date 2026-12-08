import { useRef, useState, type DragEvent, type FormEvent } from 'react';
import type { Api } from '../api.ts';
import type { DocumentSummary, JobExtract, Profile } from '../types.ts';
import { ErrorNote, Icon, Spinner, StatusPill } from './ui.tsx';

interface Props {
  client: Api;
  documents: DocumentSummary[];
  onChange: () => void;
}

export function DocumentsPanel({ client, documents, onChange }: Props) {
  const resume = documents.find((d) => d.type === 'resume');
  const jobs = documents.filter((d) => d.type === 'job');

  return (
    <section aria-labelledby="docs-heading" className="flex flex-col gap-5">
      <h2 id="docs-heading" className="sr-only">Your documents</h2>
      <ResumeCard client={client} resume={resume} onChange={onChange} />
      <JobsCard client={client} jobs={jobs} onChange={onChange} />
      <p className="flex items-start gap-2 px-1 text-xs text-ink-faint">
        <Icon name="shield" className="mt-px size-3.5 shrink-0" />
        Contact details are removed before anything is analysed, and your original file is deleted once it has been read.
      </p>
    </section>
  );
}

function ResumeCard({ client, resume, onChange }: { client: Api; resume?: DocumentSummary; onChange: () => void }) {
  const [mode, setMode] = useState<'upload' | 'paste'>('upload');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [replacing, setReplacing] = useState(false);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setText('');
      setReplacing(false);
      onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  function upload(file: File | undefined) {
    if (!file) return;
    if (file.type && file.type !== 'application/pdf') {
      setError('Please choose a PDF, or paste the text instead.');
      return;
    }
    void run(() => client.uploadResumePdf(file));
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    upload(e.dataTransfer.files[0]);
  }

  function onPaste(e: FormEvent) {
    e.preventDefault();
    void run(() => client.pasteResume(text));
  }

  const profile = resume?.status === 'ready' ? (resume.extracted as Profile | null) : null;
  const showForm = !resume || replacing || resume.status === 'failed';

  return (
    <div className="card p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <Icon name="doc" className="size-4 text-ink-muted" /> Resume
        </h3>
        {resume && <StatusPill status={resume.status} />}
      </div>

      {resume?.status === 'failed' && resume.error && <ErrorNote>{resume.error}</ErrorNote>}

      {profile && !replacing && (
        <div className="space-y-2">
          <p className="text-sm">{profile.headline}</p>
          <p className="text-xs text-ink-muted">
            {profile.skills.length} skills found
            {profile.totalYearsExperience !== null && ` · about ${profile.totalYearsExperience} years of experience`}
          </p>
          <button type="button" className="btn-ghost -ml-3 text-xs" onClick={() => setReplacing(true)}>
            Replace resume
          </button>
        </div>
      )}

      {(resume?.status === 'queued' || resume?.status === 'processing') && (
        <p className="text-sm text-ink-muted">Reading your resume. This takes about 10–20 seconds.</p>
      )}

      {showForm && (
        <div className="mt-1 space-y-3">
          <div role="tablist" aria-label="How to add your resume" className="inline-flex rounded-[var(--radius-control)] bg-surface-sunken p-1 text-xs">
            {(['upload', 'paste'] as const).map((m) => (
              <button
                key={m}
                role="tab"
                type="button"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-md px-3 py-1 font-medium ${mode === m ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted'}`}
              >
                {m === 'upload' ? 'Upload PDF' : 'Paste text'}
              </button>
            ))}
          </div>

          {mode === 'upload' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`flex flex-col items-center gap-2 rounded-[var(--radius-control)] border-2 border-dashed px-4 py-6 text-center transition-colors ${dragging ? 'border-accent bg-accent-soft' : 'border-line-strong'}`}
            >
              <Icon name="upload" className="size-6 text-ink-muted" />
              <p className="text-sm">Drop your resume PDF here</p>
              <button type="button" className="btn-primary" disabled={busy} onClick={() => fileInput.current?.click()}>
                {busy ? <Spinner /> : null} Choose file
              </button>
              <input
                ref={fileInput}
                type="file"
                accept="application/pdf"
                className="sr-only"
                aria-label="Resume PDF"
                onChange={(e) => upload(e.target.files?.[0])}
              />
              <p className="text-xs text-ink-faint">PDF with selectable text, up to 5 MB</p>
            </div>
          ) : (
            <form onSubmit={onPaste} className="space-y-2">
              <label htmlFor="resume-text" className="sr-only">Resume text</label>
              <textarea
                id="resume-text"
                className="field min-h-36 resize-y"
                placeholder="Paste your whole resume here"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <button className="btn-primary w-full" disabled={busy || text.trim().length < 200}>
                {busy ? <Spinner /> : null} Analyse resume
              </button>
            </form>
          )}
          {error && <ErrorNote>{error}</ErrorNote>}
          {replacing && (
            <button type="button" className="btn-ghost w-full text-xs" onClick={() => setReplacing(false)}>
              Cancel
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function JobsCard({ client, jobs, onChange }: { client: Api; jobs: DocumentSummary[]; onChange: () => void }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(jobs.length === 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await client.addJob(text);
      setText('');
      setOpen(false);
      onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the job');
    } finally {
      setBusy(false);
    }
  }

  async function remove(doc: DocumentSummary) {
    if (!window.confirm(`Remove ${doc.label}? Its fit analysis goes too.`)) return;
    await client.deleteDocument(doc.id).catch(() => undefined);
    onChange();
  }

  return (
    <div className="card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 font-semibold">
          <Icon name="briefcase" className="size-4 text-ink-muted" /> Job postings
        </h3>
        <span className="text-xs text-ink-faint">{jobs.length} / 10</span>
      </div>

      {jobs.length > 0 && (
        <ul className="mb-3 divide-y divide-line">
          {jobs.map((job) => {
            const extracted = job.status === 'ready' ? (job.extracted as JobExtract | null) : null;
            return (
              <li key={job.id} className="flex items-start gap-3 py-2.5">
                <span className="mt-0.5 rounded-md bg-surface-sunken px-1.5 py-0.5 font-mono text-xs text-ink-muted">
                  {job.label.replace('Job ', '')}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{extracted?.title ?? job.label}</p>
                  {extracted?.company && <p className="truncate text-xs text-ink-muted">{extracted.company}</p>}
                  {job.status === 'failed' && job.error && <p className="text-xs text-missing">{job.error}</p>}
                </div>
                {job.status !== 'ready' && <StatusPill status={job.status} />}
                <button type="button" onClick={() => void remove(job)} className="btn-ghost -mr-2 p-1.5" aria-label={`Remove ${job.label}`}>
                  <Icon name="trash" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {open ? (
        <form onSubmit={add} className="space-y-2">
          <label htmlFor="job-text" className="text-sm font-medium">Paste a job posting</label>
          <textarea
            id="job-text"
            className="field min-h-36 resize-y"
            placeholder="Paste the full posting: title, responsibilities, requirements…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex gap-2">
            <button className="btn-primary flex-1" disabled={busy || text.trim().length < 100}>
              {busy ? <Spinner /> : null} Add job
            </button>
            {jobs.length > 0 && (
              <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
                Cancel
              </button>
            )}
          </div>
          {error && <ErrorNote>{error}</ErrorNote>}
        </form>
      ) : (
        <button type="button" className="btn-ghost w-full border border-dashed border-line-strong" onClick={() => setOpen(true)} disabled={jobs.length >= 10}>
          + Add another job
        </button>
      )}
    </div>
  );
}
