'use client';

/** Opens the "New run" section below the list and scrolls to it; a plain #new-run link leaves it collapsed. */
export function NewRunButton() {
  return <a className="ui-btn ui-btn-primary ui-btn-md" href="#new-run" onClick={() => { const section = document.getElementById('new-run'); if (section instanceof HTMLDetailsElement) section.open = true; }}>New run</a>;
}
