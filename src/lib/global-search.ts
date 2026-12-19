export type SearchDestination = { label: string; detail: string; href: string; keywords: string };

const destinations: SearchDestination[] = [
  { label: 'Home', detail: 'Threads', href: '/?tab=home', keywords: 'threads conversations' },
  { label: 'Executions', detail: 'Runs', href: '/?tab=executions', keywords: 'runs execution' },
  { label: 'Tickets', detail: 'GitHub issues', href: '/?tab=tickets', keywords: 'issues' },
  { label: 'Settings', detail: 'Preferences', href: '/?tab=settings', keywords: 'preferences' },
  { label: 'Theme', detail: 'Settings · Appearance', href: '/?tab=settings&focus=theme', keywords: 'appearance light dark system' },
  { label: 'Sidebar', detail: 'Settings · Appearance', href: '/?tab=settings&focus=sidebar', keywords: 'sidebar navigation collapse' },
  { label: 'Create pull requests', detail: 'Settings · Agent runs', href: '/?tab=settings&focus=pull-requests', keywords: 'pull request agent runs' },
  { label: 'Notifications', detail: 'Settings · Notifications', href: '/?tab=settings&focus=notifications', keywords: 'notifications alerts' },
  { label: 'Developer mode', detail: 'Settings · Developer', href: '/?tab=settings&focus=developer', keywords: 'debug logs' },
  { label: 'Connectors', detail: 'Connections and repositories', href: '/?tab=connectors', keywords: 'github repository projects' },
  { label: 'Loops', detail: 'Workflows', href: '/?tab=loops', keywords: 'workflows' },
  { label: 'Rules', detail: 'Rules', href: '/?tab=rules', keywords: 'rules' },
  { label: 'Machines', detail: 'Remote machines', href: '/?tab=machines', keywords: 'remote' },
];

export function globalSearchDestinations(query: string): SearchDestination[] {
  const text = query.trim().toLowerCase();
  if (!text) return destinations;
  return destinations.filter(item => `${item.label} ${item.detail} ${item.keywords}`.toLowerCase().includes(text))
    .sort((a, b) => Number(b.label.toLowerCase().startsWith(text)) - Number(a.label.toLowerCase().startsWith(text)));
}
