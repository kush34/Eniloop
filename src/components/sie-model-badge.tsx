import { ProviderLogo } from './ui';
import './sie-model-badge.css';

export function SieModelBadge({ model }: { model: string }) {
  const label = `${model} via Superlinked SIE`;
  return <span className="sie-model-badge" role="img" aria-label={label} title={label}>
    <span className="sie-model-badge-disc"><ProviderLogo name={model}/></span>
    <span className="sie-model-badge-disc sie-model-badge-superlinked"/>
  </span>;
}
