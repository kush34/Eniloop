'use client';

import { useId, useRef, type ReactNode } from 'react';
import { Settings2, X } from 'lucide-react';
import { BrandMark, Button, IconTile, StatusPill, type Tone } from '../components/ui';

export function ConnectorCard({ name, slug, mono, description, status, actions, settings, settingsLabel = 'Manage', onSettingsClose }: {
  name: string;
  slug: string;
  mono?: boolean;
  description: ReactNode;
  status?: { label: string; tone: Tone };
  actions?: ReactNode;
  settings?: ReactNode;
  settingsLabel?: string;
  onSettingsClose?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const dialogId = useId();

  return <article className="connector-card-entry" aria-labelledby={titleId}>
    <div className="connector-card-body">
      <div className="connector-card-head">
        <IconTile size="lg"><BrandMark slug={slug} mono={mono} size={22}/></IconTile>
        <h3 id={titleId}>{name}</h3>
        {status && <StatusPill tone={status.tone}>{status.label}</StatusPill>}
      </div>
      <p className="connector-card-description">{description}</p>
    </div>
    {(actions || settings) && <div className="connector-card-footer">
      {actions}
      {settings && <Button variant={status ? 'ghost' : 'secondary'} aria-haspopup="dialog" aria-controls={dialogId} onClick={() => dialog.current?.showModal()}>
        {status && <Settings2 size={16} aria-hidden="true"/>} {settingsLabel}<span className="sr-only"> {name}</span>
      </Button>}
    </div>}
    {settings && <dialog ref={dialog} id={dialogId} className="connector-dialog" aria-labelledby={`${dialogId}-title`} onClose={onSettingsClose} onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div className="connector-dialog-inner">
        <header>
          <h2 id={`${dialogId}-title`}>{name} settings</h2>
          <Button variant="ghost" aria-label="Close settings" onClick={() => dialog.current?.close()}><X size={18} aria-hidden="true"/></Button>
        </header>
        {settings}
      </div>
    </dialog>}
  </article>;
}
