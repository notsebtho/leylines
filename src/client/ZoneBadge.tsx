import type { Zone } from '../shared/zones';

export function ZoneBadge({ zone, compact }: { zone: Zone; compact?: boolean }) {
  const tag = zone.kind === 'road' ? (zone.hideout ? 'Roads · HO' : 'Roads') : zone.city ? 'City' : zone.color;
  return (
    <span className="badge">
      <i className={`dot c-${zone.color}`} />
      <b>{zone.name}</b>
      {!compact && <small>{tag}{zone.tier ? ` · T${zone.tier}` : ''}</small>}
    </span>
  );
}
