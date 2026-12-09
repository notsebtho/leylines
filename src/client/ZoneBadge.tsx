import type { Zone } from '../shared/zones';
import { CITY_MARKERS, CityGlyph } from './RoyalCityIcon';
import { ZoneName } from './ZoneName';

export function ZoneBadge({ zone, compact }: { zone: Zone; compact?: boolean }) {
  const city = CITY_MARKERS.get(zone.id);
  const tag = zone.kind === 'road' ? (zone.hideout ? 'Roads · HO' : 'Roads') : zone.city ? 'City' : zone.color;
  return (
    <span className="badge">
      {city ? (
        <svg width="13" height="13" viewBox="-10 -10 20 20" className="royal-badge-icon" aria-hidden="true">
          <CityGlyph city={city} r={8.5} />
        </svg>
      ) : (
        <i className={`dot c-${zone.color}`} />
      )}
      <b><ZoneName zone={zone} /></b>
      {!compact && <small>{tag}{zone.tier ? ` · T${zone.tier}` : ''}</small>}
    </span>
  );
}
