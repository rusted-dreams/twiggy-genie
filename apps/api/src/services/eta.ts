export const SPEED_KMH = 20;
export const HANDOFF_MIN = 3;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Travel minutes (unrounded): distance at ~20 km/h plus a 3 minute handoff. */
export function travelMinutes(distanceKm: number): number {
  return (distanceKm / SPEED_KMH) * 60 + HANDOFF_MIN;
}

/** ETA = max prep time of the items + travel, rounded up. */
export function etaMinutes(prepMinutes: number[], distanceKm: number): number {
  const prep = prepMinutes.length ? Math.max(...prepMinutes) : 0;
  return Math.ceil(prep + travelMinutes(distanceKm));
}
