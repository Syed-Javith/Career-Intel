import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { Api } from './api.ts';
import { ChatPanel } from './components/ChatPanel.tsx';
import { DocumentsPanel } from './components/DocumentsPanel.tsx';
import { FitDashboard } from './components/FitDashboard.tsx';
import { ErrorNote, Icon, Spinner } from './components/ui.tsx';
import { useChat, useDocuments, useFit, useWorkspace } from './hooks.ts';
import type { JobExtract } from './types.ts';

export function App() {
  const { workspaceId, client, error, reset, retry } = useWorkspace();

  if (error) {
    return (
      <Centered>
        <ErrorNote>{error}</ErrorNote>
        <button type="button" className="btn-primary" onClick={retry}>Try again</button>
      </Centered>
    );
  }
  if (!client || !workspaceId) {
    return (
      <Centered>
        <Spinner className="size-5 text-ink-muted" />
      </Centered>
    );
  }
  // Keyed on the client so a workspace reset starts from a clean slate.
  return <Workspace key={workspaceId} client={client} onReset={reset} />;
}

type Tab = 'documents' | 'fit' | 'chat';

function Workspace({ client, onReset }: { client: Api; onReset: () => Promise<void> }) {
  const docs = useDocuments(client);
  const documents = docs.state.status === 'ready' ? docs.state.data : [];
  const readyKey = documents.filter((d) => d.status === 'ready').map((d) => d.id).join(',');
  const fit = useFit(client, readyKey);
  const chat = useChat(client);
  const [tab, setTab] = useState<Tab>('documents');

  const resumeReady = documents.some((d) => d.type === 'resume' && d.status === 'ready');
  const readyJobs = documents.filter((d) => d.type === 'job' && d.status === 'ready');
  const pendingJobs = documents.filter((d) => d.type === 'job' && (d.status === 'queued' || d.status === 'processing')).length;

  const suggestions = useMemo(() => {
    const first = readyJobs[0];
    const second = readyJobs[1];
    const title = (d: typeof first) => (d?.extracted as JobExtract | null)?.title ?? d?.label;
    return [
      first && `What skills am I missing for ${first.label} (${title(first)})?`,
      second ? `How does my experience align with ${second.label}?` : first && `How does my experience align with ${first.label}?`,
      readyJobs.length > 1 ? 'Which of these jobs am I the strongest fit for, and why?' : 'What are my strongest selling points for this role?',
      first && `What interview questions should I prepare for ${first.label}?`,
    ].filter((s): s is string => Boolean(s));
  }, [readyJobs]);

  const ask = useCallback(
    (question: string) => {
      setTab('chat');
      void chat.send(question);
    },
    [chat],
  );

  async function confirmReset() {
    if (window.confirm('Start over? This deletes your resume, jobs and chat from the server.')) await onReset();
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: 'documents', label: 'Documents' },
    { id: 'fit', label: 'Fit' },
    { id: 'chat', label: 'Chat' },
  ];

  return (
    <div className="mx-auto flex min-h-dvh max-w-[1600px] flex-col">
      <header className="flex items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-lg bg-accent text-on-accent">
            <Icon name="spark" />
          </span>
          <div>
            <h1 className="text-base font-semibold leading-tight">Career Intel</h1>
            <p className="text-xs text-ink-muted">Your resume against the jobs you want</p>
          </div>
        </div>
        <button type="button" className="btn-ghost shrink-0 whitespace-nowrap text-xs" onClick={() => void confirmReset()}>
          <Icon name="reset" /> Start over
        </button>
      </header>

      {docs.state.status === 'error' && (
        <div className="px-4 sm:px-6">
          <ErrorNote>{docs.state.message}</ErrorNote>
        </div>
      )}

      {/* Below xl the three areas become tabs, so each gets the full width. */}
      <nav aria-label="Sections" className="sticky top-0 z-10 flex gap-1 border-b border-line bg-canvas/95 px-4 backdrop-blur sm:px-6 xl:hidden">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-medium ${tab === t.id ? 'border-accent text-ink' : 'border-transparent text-ink-muted hover:text-ink'}`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <main className="grid flex-1 gap-6 px-4 py-5 sm:px-6 xl:grid-cols-[minmax(300px,340px)_minmax(0,1fr)_minmax(360px,440px)]">
        <div className={tab === 'documents' ? '' : 'hidden xl:block'}>
          {docs.state.status === 'loading' ? (
            <div className="card h-64 animate-pulse bg-surface-sunken" aria-busy="true" />
          ) : (
            <DocumentsPanel client={client} documents={documents} onChange={() => void docs.refresh()} />
          )}
        </div>
        <div className={tab === 'fit' ? '' : 'hidden xl:block'}>
          <FitDashboard state={fit} pendingJobs={pendingJobs} onAsk={ask} />
        </div>
        <div className={`${tab === 'chat' ? '' : 'hidden xl:block'} h-[calc(100dvh-9.5rem)] xl:sticky xl:top-5 xl:h-[calc(100dvh-7.5rem)]`}>
          <ChatPanel
            messages={chat.messages}
            loaded={chat.loaded}
            busy={chat.busy}
            readiness={{ resume: resumeReady, jobs: readyJobs.length }}
            suggestions={suggestions}
            onSend={(q) => void chat.send(q)}
            onStop={chat.stop}
            onRetry={chat.retry}
            onAddDocuments={() => setTab('documents')}
          />
        </div>
      </main>
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="grid min-h-dvh place-items-center p-6"><div className="flex flex-col items-center gap-3">{children}</div></div>;
}
