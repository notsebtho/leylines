import { getZoneCodeInfo, type Zone } from '../shared/zones';

/** Renders a zone's name, appending its Portaler-style "[CODE]" (with type tooltip) for Roads zones. */
export function ZoneName({ zone }: { zone: Pick<Zone, 'id' | 'name' | 'kind' | 'type' | 'code'> }) {
  const info = getZoneCodeInfo(zone);
  if (!info) return <>{zone.name}</>;
  return (
    <>
      {zone.name}{' '}
      <span className="zone-code" title={info.tooltip}>[{info.code}]</span>
    </>
  );
}
