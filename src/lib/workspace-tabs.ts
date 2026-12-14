const workspaceTabs = new Set(['home', 'loops', 'executions', 'tickets', 'rules', 'connectors', 'machines', 'settings']);

export function isWorkspaceTab(tab: string | null) {
  return tab === null || workspaceTabs.has(tab);
}

/** Server-rendered detail and filter URLs must fetch their matching server data. */
export function isShallowWorkspaceDestination(href: string) {
  if (!href.startsWith('/?')) return false;
  const params = new URLSearchParams(href.slice(2).split('#', 1)[0]);
  const tab = params.get('tab');
  if (!isWorkspaceTab(tab)) return false;
  if (tab === null || tab === 'home' || tab === 'executions' || tab === 'machines' || tab === 'settings') return true;
  return [...params.keys()].every(key => key === 'tab');
}
