export function isWorkspaceTab(tab: string | null) {
  return tab === null || tab === 'home' || tab === 'executions' || tab === 'settings';
}
