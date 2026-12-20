'use client';

import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { posthog } from 'posthog-js';
import { PromptBox, type PromptBoxProps } from '../components/prompt-box';
import { ProviderLogo } from '../components/ui';
import { ModelPicker } from '../components/model-picker';
import { modelLabel } from '../lib/model-options';
import { SieModelBadge } from '../components/sie-model-badge';
import type { StreamingResponseStatus } from '../components/streaming-response';
import type { ThreadMessage } from '../lib/thread-chat';
import { notifyThreadReply } from './completion-notifications';
import { useHomeCache } from './thread-navigation';
import { ThinkingReply, ThreadPrompt, ThreadReply } from './thread-prompt';

type Shown = ThreadMessage & { status?: StreamingResponseStatus };

export function ThreadChatLayout({ headingId, title, intro, children, aboveInput, composer, scroll }: {
  headingId: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
  aboveInput?: ReactNode;
  composer: PromptBoxProps;
  scroll?: Pick<ComponentProps<'div'>, 'ref' | 'onScroll'>;
}) {
  return <section className="thread-ask" aria-labelledby={headingId}>
    <div className="thread-ask-scroll" {...scroll}>
      {intro}
      <h2 id={headingId} className="thread-ask-title">{title}</h2>
      {children}
    </div>
    {aboveInput}
    <div className="home-prompt"><PromptBox efforts={[{ id: 'ask', label: 'Ask' }]} hint={null} {...composer}/></div>
  </section>;
}

/**
 * Talk to a thread; answers stream in. `endpoint` is a run's questions or a chat's messages.
 * Server history refreshes while idle, and a reply in progress stays visible.
 * `opening` is sent once for a new or confirmed empty chat.
 */
export function ThreadChat({ endpoint, csrf, initial, title, opening, suggestions, onChanged, model, models, notification, workingKey, aboveInput, composerAction, children }: { endpoint: string; csrf: string; initial: ThreadMessage[]; title: string; opening?: string; suggestions: string[]; onChanged: (change?: { exchange: ThreadMessage[]; previousCount: number }) => void; model?: string; models?: string[]; notification?: { title: string; href: string; id: string }; workingKey: string; aboveInput?: ReactNode; composerAction?: ReactNode; children?: ReactNode }) {
  const { setThreadWorking } = useHomeCache();
  const [messages, setMessages] = useState<Shown[]>(initial);
  const [selectedModel, setSelectedModel] = useState(model ?? '');
  const [handoffs, setHandoffs] = useState<{ at: number; from: string; to: string; applied: boolean }[]>([]);
  // The picker changes at once and saves behind it; only a send made before the save finishes waits for it.
  const modelSave = useRef<{ turn: number; saved: string; pending: Promise<boolean> | null }>({ turn: 0, saved: model ?? '', pending: null });
  function changeModel(next: string) {
    const save = modelSave.current, turn = ++save.turn, previous = save.pending, at = messages.length;
    setSelectedModel(next); setError('');
    save.pending = (async () => {
      await previous;
      if (turn !== save.turn) return true;
      try {
        const response = await fetch(endpoint, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf, model: next }) });
        if (!response.ok) throw new Error(await response.text());
        const from = save.saved;
        save.saved = next;
        if (at && from !== next) setHandoffs(current => [...current, { at, from, to: next, applied: false }]);
        onChanged();
        return true;
      } catch (failure) {
        if (turn !== save.turn) return true;
        setSelectedModel(save.saved);
        setError(failure instanceof Error && failure.message ? failure.message : 'Unable to change model.');
        return false;
      } finally {
        if (turn === save.turn) save.pending = null;
      }
    })();
  }
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const attemptedOpening = useRef(false);
  useEffect(() => () => { abort.current?.abort(); setThreadWorking(workingKey, false); }, [setThreadWorking, workingKey]);
  useEffect(() => {
    if (!busy) setMessages(current => initial.length >= current.length ? initial : current);
  }, [initial, busy]);
  // Scheduled rather than sent inline, so a mount that is immediately undone (React's dev double mount) cancels it.
  useEffect(() => {
    if (!opening || attemptedOpening.current || initial.length || messages.length || busy) return;
    const timer = window.setTimeout(() => {
      attemptedOpening.current = true;
      void ask(opening);
    }, 0);
    return () => window.clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opening, initial.length, messages.length, busy]);
  const sequence = useRef(0);

  async function ask(question: string) {
    question = question.trim();
    if (!question || abort.current) return;
    const key = `${Date.now()}-${++sequence.current}`;
    const userId = `local-u${key}`, replyId = `local-a${key}`;
    setValue(''); setError(''); setBusy(true); setThreadWorking(workingKey, true);
    setMessages(current => [...current, { id: userId, role: 'user', content: question }, { id: replyId, role: 'assistant', content: '', status: 'streaming' }]);
    requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    const update = (patch: Partial<Shown>) => setMessages(current => current.map(message => message.id === replyId ? { ...message, ...patch } : message));
    const controller = new AbortController();
    abort.current = controller;
    let text = '';
    let readingReply = false;
    try {
      if (modelSave.current.pending && !await modelSave.current.pending) throw new Error('Unable to change model.');
      if (posthog.__loaded) posthog.addExceptionStep('Chat reply requested');
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf, question }), signal: controller.signal });
      if (!response.ok || !response.body) throw new Error(response.status === 500 || !response.body ? 'Unable to answer right now. Please try again.' : await response.text());
      setHandoffs(current => current.map(handoff => handoff.at <= messages.length && handoff.to === selectedModel ? { ...handoff, applied: true } : handoff));
      if (posthog.__loaded) posthog.addExceptionStep('Chat reply stream opened', { http_status: response.status });
      readingReply = true;
      const reader = response.body.getReader(), decoder = new TextDecoder();
      for (;;) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        text += decoder.decode(chunk, { stream: true });
        update({ content: text });
      }
      text += decoder.decode();
      readingReply = false;
      update({ content: text, status: 'done' });
      if (text && notification) notifyThreadReply(notification.title, notification.href, notification.id);
      onChanged(text ? { exchange: [{ id: userId, role: 'user', content: question }, { id: replyId, role: 'assistant', content: text }], previousCount: messages.length } : undefined);
    } catch (failure) {
      if (readingReply && !controller.signal.aborted && posthog.__loaded) {
        posthog.captureException(failure, {
          eniloop_operation: text ? 'Read chat reply after partial output' : 'Read chat reply before first output',
          eniloop_route: endpoint.startsWith('/api/runs/') ? '/api/runs/[id]/chat' : '/api/chats/[id]/messages',
          eniloop_release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA ?? process.env.NEXT_PUBLIC_ENILOOP_RELEASE,
          $request_method: 'POST',
        });
      }
      if (controller.signal.aborted && text) { update({ status: 'stopped' }); onChanged(); }
      else {
        // Nothing arrived: take the question back so it can be sent again.
        setMessages(current => current.filter(message => message.id !== userId && message.id !== replyId));
        setValue(question);
        if (!controller.signal.aborted) setError(failure instanceof Error && failure.message ? failure.message : 'Unable to answer right now. Please try again.');
      }
    } finally {
      setBusy(false);
      setThreadWorking(workingKey, false);
      abort.current = null;
    }
  }

  const lastQuestion = messages.findLast(message => message.role === 'user')?.content;
  const headingId = `ask-${endpoint.replace(/\W+/g, '-')}`;
  const showingOpening = !!opening && !initial.length && !messages.length && !attemptedOpening.current;
  return <ThreadChatLayout headingId={headingId} title={title} intro={children} aboveInput={aboveInput} composer={{
    value, onValueChange: setValue, onSubmit: prompt => void ask(prompt), disabled: showingOpening, status: busy ? 'streaming' : 'idle', onStop: () => abort.current?.abort(),
    actions: <>{composerAction}{!!models?.length && <ModelPicker className="home-model-picker thread-model-picker" iconOnly={!!messages.length || !!opening} models={models.map(name => ({ id: name, name: modelLabel(name), icon: <ProviderLogo name={name}/> }))} value={selectedModel} onChange={changeModel}/>}</>,
    placeholder: messages.length ? 'Ask a follow-up…' : suggestions,
    inputProps: { 'aria-label': title },
  }}>
    {showingOpening && <div className="thread-ask-log" role="log"><ThreadPrompt text={opening}/><ThinkingReply/></div>}
    {!!messages.length && <div className="thread-ask-log" role="log" aria-live="polite">
      {messages.map((message, index) => <div className="thread-message-group" key={message.id}>{handoffs.filter(handoff => handoff.at === index).map((handoff, i) => <p className="thread-handoff" role="status" key={i}>Context handoff: {modelLabel(handoff.from)} → {modelLabel(handoff.to)}{handoff.applied ? '' : ' · Applies to the next reply'}</p>)}{message.role === 'user'
        ? <ThreadPrompt text={message.content}/>
        : <ThreadReply className="thread-ask-answer" text={message.content} status={message.status ?? 'done'}
            caretContent={selectedModel ? <SieModelBadge model={selectedModel}/> : undefined}
            onRetry={index === messages.length - 1 && !busy && lastQuestion ? () => void ask(lastQuestion) : undefined}/>}</div>)}
      {handoffs.filter(handoff => handoff.at >= messages.length).map((handoff, i) => <p className="thread-handoff" role="status" key={i}>Context handoff: {modelLabel(handoff.from)} → {modelLabel(handoff.to)}{handoff.applied ? '' : ' · Applies to the next reply'}</p>)}
      <div ref={end}/>
    </div>}
    {error && <p className="notice" role="alert">{error}</p>}
  </ThreadChatLayout>;
}
