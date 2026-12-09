import type { Zone } from '../shared/zones';
import { ROYAL_CITIES, RoyalCityGlyph } from './RoyalCityIcon';

export function ZoneBadge({ zone, compact }: { zone: Zone; compact?: boolean }) {
  const royal = ROYAL_CITIES.get(zone.id);
  const tag = zone.kind === 'road' ? (zone.hideout ? 'Roads · HO' : 'Roads') : zone.city ? 'City' : zone.color;
  return (
    <span className="badge">
      {royal ? (
        <svg width="13" height="13" viewBox="-10 -10 20 20" className="royal-badge-icon" aria-hidden="true">
          <RoyalCityGlyph city={royal} r={8.5} />
        </svg>
      ) : (
        <i className={`dot c-${zone.color}`} />
      )}
      <b>{zone.name}</b>
      {!compact && <small>{tag}{zone.tier ? ` · T${zone.tier}` : ''}</small>}
    </span>
  );
}
