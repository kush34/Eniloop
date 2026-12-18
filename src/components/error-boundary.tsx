'use client';

import { Component, type ReactNode } from 'react';
import { posthog } from 'posthog-js';
import { Button, EmptyState } from './ui';

type Props = { children: ReactNode; resetKey?: string };
type State = { error?: Error & { digest?: string }; resetKey?: string };

/** Keeps the surrounding shell (sidebar, header) usable when one screen crashes. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = {};

  static getDerivedStateFromError(error: Error & { digest?: string }): State {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { error: undefined, resetKey: props.resetKey };
  }

  componentDidCatch(error: Error & { digest?: string }) {
    if (posthog.__loaded) posthog.captureException(error, error.digest ? { digest: error.digest } : undefined);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return <div role="alert" style={{ padding: 'var(--space-6)' }}>
      <EmptyState title="This screen hit an error" action={<div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
        <Button variant="primary" onClick={() => this.setState({ error: undefined })}>Try again</Button>
        <Button onClick={() => location.reload()}>Reload page</Button>
      </div>}>
        The error was recorded. Other tabs still work, or try this screen again.
      </EmptyState>
    </div>;
  }
}
