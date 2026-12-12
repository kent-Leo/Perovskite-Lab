import { ChevronDown, ChevronUp } from 'lucide-react';
import './SectionToggle-2026.12.12.css';

export function SectionToggle({
  name,
  expanded,
  controls,
  onToggle,
}: {
  name: string;
  expanded: boolean;
  controls: string;
  onToggle(): void;
}) {
  const Icon = expanded ? ChevronUp : ChevronDown;
  const action = expanded ? '收起' : '展开';
  return (
    <button
      type="button"
      className="small-button section-toggle"
      aria-expanded={expanded}
      aria-controls={controls}
      aria-label={`${action}${name}`}
      onClick={onToggle}
    >
      <Icon size={16} aria-hidden="true" />
      {action}
    </button>
  );
}
