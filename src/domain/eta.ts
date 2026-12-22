export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** ETA = longest prep time + straight-line travel time at the configured speed, rounded up. */
export function etaMinutes(prepMinutes: number, distanceKm: number, speedKmh: number): number {
  return Math.ceil(prepMinutes + (distanceKm / speedKmh) * 60 - 1e-9);
}
