import { CopyRunLogs } from './copy-run-logs';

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
