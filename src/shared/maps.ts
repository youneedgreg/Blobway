/**
 * Real-map days: oats on real places. The famous slime-mould experiment grew
 * a network between oat flakes laid out like cities around Tokyo; this is the
 * same idea as a puzzle.
 *
 * Coordinates come from each city's Wikipedia article (checked 27 Nov 2026).
 * Add a map by adding a MapSet with sourced coordinates and a date in MAP_DAYS.
 */
import {
  DISH_RADIUS,
  type DishWithTree,
  finishDish,
  OAT_SPACING,
  OAT_ZONE,
} from './dish.ts'
import {dist, round, type Vec} from './geometry.ts'
import type {Dish} from './types.ts'

export type Place = {name: string; lat: number; lon: number}
export type MapSet = {
  id: string
  title: string
  /** What the dish title calls the places, e.g. "Around Tokyo: 8 cities". */
  noun: string
  places: Place[]
  sources: string[]
}

export const MAPS: Record<string, MapSet> = {
  tokyo: {
    id: 'tokyo',
    title: 'Around Tokyo',
    noun: 'cities',
    places: [
      {name: 'Tokyo', lat: 35.68972, lon: 139.69222},
      {name: 'Yokohama', lat: 35.44417, lon: 139.63806},
      {name: 'Saitama', lat: 35.86139, lon: 139.64556},
      {name: 'Chiba', lat: 35.607278, lon: 140.106361},
      {name: 'Hachioji', lat: 35.666444, lon: 139.316},
      {name: 'Odawara', lat: 35.25, lon: 139.15},
      {name: 'Narita', lat: 35.77667, lon: 140.31833},
      {name: 'Kashiwa', lat: 35.867583, lon: 139.97575},
    ],
    sources: [
      'https://en.wikipedia.org/wiki/Tokyo',
      'https://en.wikipedia.org/wiki/Yokohama',
      'https://en.wikipedia.org/wiki/Saitama_(city)',
      'https://en.wikipedia.org/wiki/Chiba_(city)',
      'https://en.wikipedia.org/wiki/Hachi%C5%8Dji',
      'https://en.wikipedia.org/wiki/Odawara',
      'https://en.wikipedia.org/wiki/Narita,_Chiba',
      'https://en.wikipedia.org/wiki/Kashiwa',
    ],
  },
  kenya: {
    id: 'kenya',
    title: 'Across Kenya',
    noun: 'towns',
    places: [
      {name: 'Nairobi', lat: -1.28639, lon: 36.81722},
      {name: 'Mombasa', lat: -4.05, lon: 39.667},
      {name: 'Kisumu', lat: -0.083, lon: 34.767},
      {name: 'Garissa', lat: -0.45694, lon: 39.65833},
      {name: 'Lodwar', lat: 3.117, lon: 35.6},
      {name: 'Marsabit', lat: 2.33333, lon: 37.98333},
      {name: 'Voi', lat: -3.39056, lon: 38.57694},
      {name: 'Wajir', lat: 1.75, lon: 40.05},
    ],
    sources: [
      'https://en.wikipedia.org/wiki/Nairobi',
      'https://en.wikipedia.org/wiki/Mombasa',
      'https://en.wikipedia.org/wiki/Kisumu',
      'https://en.wikipedia.org/wiki/Garissa',
      'https://en.wikipedia.org/wiki/Lodwar',
      'https://en.wikipedia.org/wiki/Marsabit',
      'https://en.wikipedia.org/wiki/Voi',
      'https://en.wikipedia.org/wiki/Wajir',
    ],
  },
}

/** UTC dates that use a real map instead of a generated dish. */
export const MAP_DAYS: Record<string, string> = {
  '2026-12-10': 'tokyo',
  '2026-12-15': 'kenya',
}

/**
 * Flat projection (fine at city scale): east is +x, north is up (-y on
 * screen). Centred on the bounding box and scaled so the farthest place sits
 * 1 mm inside the oat zone.
 */
export function projectPlaces(places: readonly Place[]): Vec[] {
  const lat0 = places.reduce((s, p) => s + p.lat, 0) / places.length
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111.32
  const ky = 110.57
  const raw = places.map(p => ({x: p.lon * kx, y: -p.lat * ky}))
  const xs = raw.map(p => p.x)
  const ys = raw.map(p => p.y)
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2
  const centred = raw.map(p => ({x: p.x - cx, y: p.y - cy}))
  const far = Math.max(...centred.map(p => Math.hypot(p.x, p.y)))
  const k = (OAT_ZONE - 1) / far
  return centred.map(p => ({x: round(p.x * k), y: round(p.y * k)}))
}

/** Check a map can be played: oats far enough apart to tap. */
export function mapProblems(map: MapSet): string[] {
  const pts = projectPlaces(map.places)
  const out: string[] = []
  if (map.places.length < 4 || map.places.length > 9)
    out.push('a map needs 4 to 9 places')
  pts.forEach((p, i) => {
    pts.forEach((q, j) => {
      if (i < j && dist(p, q) < OAT_SPACING) {
        out.push(
          `${map.places[i]?.name} and ${map.places[j]?.name} are too close at dish scale`,
        )
      }
    })
  })
  return out
}

/** The dish for a real-map day. The slime starts on the first place. */
export function mapDish(
  map: MapSet,
  date: string,
  number: number,
): DishWithTree {
  const base: Omit<Dish, 'perfect' | 'straight' | 'v'> = {
    id: `d-${date}`,
    date,
    number,
    title: `${map.title}: ${map.places.length} ${map.noun}`,
    style: 'map',
    radius: DISH_RADIUS,
    spore: 0,
    oats: projectPlaces(map.places),
    salt: [],
    labels: map.places.map(p => p.name),
  }
  return finishDish(base)
}
