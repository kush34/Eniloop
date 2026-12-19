import { CopyRunLogs } from './copy-run-logs';
import { StreamingResponse, type StreamingResponseProps } from '../components/streaming-response';
import { PromptBox } from '../components/prompt-box';

export function CopyPrompt({ text }: { text: string }) {
  return <div className="thread-prompt-actions"><CopyRunLogs logs={text} label="prompt" disabled={false}/></div>;
}

export function ThreadPrompt({ text, status }: { text: string; status?: string }) {
  return <div className="thread-prompt">
    <p className="thread-ask-question">{text}</p>
    <div className="thread-prompt-footer">
      {status && <span role="status">{status}</span>}
      <CopyPrompt text={text}/>
    </div>
  </div>;
}

export function ThreadReply({ text, status, caretContent, ...props }: StreamingResponseProps) {
  const thinking = status === 'streaming' && !text;
  return <div className={thinking ? 'thread-thinking' : undefined}>
    {thinking && <span role="status">Thinking…</span>}
    <StreamingResponse {...props} text={text} status={status} caretContent={thinking ? undefined : caretContent}/>
  </div>;
}

export function ThinkingReply() {
  return <ThreadReply text="" status="streaming" actions={false}/>;
}

export function PendingThread({ prompt }: { prompt: string }) {
  return <div className="thread-chat"><section className="thread-ask" aria-label="Thread">
    <div className="thread-ask-scroll" role="log"><ThreadPrompt text={prompt}/><ThinkingReply/></div>
    <div className="home-prompt"><PromptBox disabled efforts={[{ id: 'ask', label: 'Ask' }]} placeholder="Send a follow-up…" hint={null} inputProps={{ 'aria-label': 'Message' }}/></div>
  </section></div>;
}
