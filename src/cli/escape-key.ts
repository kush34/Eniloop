type EscapeKey = { name: string; defaultPrevented: boolean; preventDefault(): void };

/** Dismiss an open selector before cancelling the active session. */
export function handleEscape(key: EscapeKey, closeSelector: (() => void) | undefined, cancel: () => boolean) {
  if (key.name !== 'escape' || key.defaultPrevented) return;
  if (closeSelector) { key.preventDefault(); closeSelector(); return; }
  if (cancel()) key.preventDefault();
}
