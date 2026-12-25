export type BoundaryMapping = { code: string; body_id: string; type: string }
export type StagedBoundary = { body_id: string; geometries: Array<Record<string, unknown>> }
export type BoundaryStageResult = { boundaries: StagedBoundary[]; skippedFeatureCount: number }

type Position = number[]
type PolygonCoordinates = Position[][]
type Geometry =
  | { type: 'Polygon'; coordinates: PolygonCoordinates }
  | { type: 'MultiPolygon'; coordinates: PolygonCoordinates[] }

const inHarrisBounds = (lon: number, lat: number) => lon >= -96 && lon <= -94.8 && lat >= 29.4 && lat <= 30.2

function validRing(ring: Position[]) {
  if (ring.length < 4) return false
  const first = ring[0]!
  const last = ring[ring.length - 1]!
  if (first[0] !== last[0] || first[1] !== last[1]) return false
  return ring.every(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat) && inHarrisBounds(lon!, lat!))
}

function validGeometry(value: unknown): value is Geometry {
  if (!value || typeof value !== 'object') return false
  const geometry = value as { type?: unknown; coordinates?: unknown }
  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates.length > 0 && geometry.coordinates.every((ring) => Array.isArray(ring) && validRing(ring as Position[]))
  }
  if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates.length > 0 && geometry.coordinates.every((polygon) =>
      Array.isArray(polygon) && polygon.length > 0 && polygon.every((ring) => Array.isArray(ring) && validRing(ring as Position[])),
    )
  }
  return false
}

export const BOUNDARY_LAYERS = ['City', 'School', 'College', 'HCAD_MUD', 'HCAD_Water_Districts'] as const
export type BoundaryLayer = typeof BOUNDARY_LAYERS[number]

// HCAD's City/School/College downloads, and the county's two water-district layers
// (district coverage plan 0.4), which hold every Water Code district as type `mud`.
const LAYER_BODY_TYPES: Record<BoundaryLayer, string> = {
  City: 'city_council', School: 'school_board', College: 'college_board', HCAD_MUD: 'mud', HCAD_Water_Districts: 'mud',
}

/** Size, format, CRS and non-empty checks shared by every boundary file. */
function readFeatures(text: string): unknown[] {
  if (Buffer.byteLength(text, 'utf8') > 30 * 1024 * 1024) throw new Error('Boundary GeoJSON exceeds the 30 MB staging limit.')
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('Boundary staging input is not valid GeoJSON.') }
  if (!parsed || typeof parsed !== 'object') throw new Error('Boundary staging input is not a FeatureCollection.')
  const collection = parsed as { type?: unknown; crs?: { properties?: { name?: unknown } }; features?: unknown }
  if (collection.type !== 'FeatureCollection' || !Array.isArray(collection.features) || collection.features.length === 0) {
    throw new Error('Boundary staging input must be a non-empty FeatureCollection.')
  }
  const crs = collection.crs?.properties?.name
  if (crs && !/4326|CRS84|WGS.?84/i.test(String(crs))) throw new Error('Reproject the boundary GeoJSON to EPSG:4326 first.')
  return collection.features
}

/** Validates HCAD polygon exports after reprojection to GeoJSON's WGS84 coordinates. */
export function stageHcadBoundaries(text: string, sourceLayer: BoundaryLayer, mappings: readonly BoundaryMapping[]): BoundaryStageResult {
  const features = readFeatures(text)
  const allowedTypes = new Set([LAYER_BODY_TYPES[sourceLayer]])
  const bodyByCode = new Map(mappings.filter((row) => allowedTypes.has(row.type)).map((row) => [row.code, row.body_id]))
  const byBody = new Map<string, Array<Record<string, unknown>>>()
  let skippedFeatureCount = 0
  for (const raw of features) {
    if (!raw || typeof raw !== 'object') throw new Error('Boundary staging contains an invalid feature.')
    const feature = raw as { type?: unknown; properties?: Record<string, unknown> | null; geometry?: unknown }
    if (feature.type !== 'Feature' || !feature.properties || !validGeometry(feature.geometry)) {
      throw new Error('Boundary staging contains an invalid or unsupported polygon feature.')
    }
    const code = String(feature.properties.Code ?? feature.properties.code ?? '').trim().padStart(3, '0')
    const bodyId = bodyByCode.get(code)
    if (!bodyId) { skippedFeatureCount++; continue }
    const geometry = feature.geometry.type === 'Polygon'
      ? { type: 'MultiPolygon', coordinates: [feature.geometry.coordinates] }
      : feature.geometry
    const list = byBody.get(bodyId) ?? []
    list.push(geometry)
    byBody.set(bodyId, list)
  }
  if (byBody.size === 0) throw new Error('No HCAD boundary features matched the curated body map.')
  return { boundaries: [...byBody].map(([body_id, geometries]) => ({ body_id, geometries })), skippedFeatureCount }
}

// Regional water authorities and METRO (remaining-bodies plan, Phases D and E). They charge no property
// tax, so they have no HCAD code: data/boundary-sources.yaml names the exact source features of each one.

export const AUTHORITY_LAYERS = ['NHCRWA_Boundary', 'HGSD_WaterAuthorities', 'NFBWA_Boundary', 'METRO_Service_Area'] as const
export type AuthorityLayer = typeof AUTHORITY_LAYERS[number]

export type AuthorityBody = {
  body_id: string
  /** Values of the layer's `source_code_field` that make up this body. */
  features: readonly string[]
  /** The source's own area figure. A renumbered feature or a lost hole changes the area, and the file is refused. */
  square_miles: number
  /** Places checked against an official source, re-tested on every run. */
  sample_points: ReadonlyArray<{ name: string; longitude: number; latitude: number; inside: boolean }>
}

const AREA_TOLERANCE = 0.01
const EARTH_RADIUS_MILES = 3958.7613
const radians = (degrees: number) => (degrees * Math.PI) / 180

function ringSquareMiles(ring: Position[]): number {
  let sum = 0
  for (let i = 1; i < ring.length; i++) {
    const [lon1, lat1] = ring[i - 1]!
    const [lon2, lat2] = ring[i]!
    sum += radians(lon2! - lon1!) * (2 + Math.sin(radians(lat1!)) + Math.sin(radians(lat2!)))
  }
  return Math.abs((sum * EARTH_RADIUS_MILES ** 2) / 2)
}

function inRing(ring: Position[], lon: number, lat: number): boolean {
  let inside = false
  for (let i = 1; i < ring.length; i++) {
    const [x1, y1] = ring[i - 1]!
    const [x2, y2] = ring[i]!
    if (y1! > lat !== y2! > lat && lon < ((x2! - x1!) * (lat - y1!)) / (y2! - y1!) + x1!) inside = !inside
  }
  return inside
}

/** A point strictly inside the ring (rings may share corners, so a corner can't show which ring holds which). */
function interiorPoint(ring: Position[]): [number, number] {
  const levels = [...new Set(ring.map(([, lat]) => lat!))].sort((a, b) => a - b)
  let best: { width: number; point: [number, number] } | null = null
  // Halfway between two neighboring vertex levels, no scan line passes through a corner.
  const step = Math.max(1, Math.floor(levels.length / 50))
  for (let i = 1; i < levels.length; i += step) {
    const lat = (levels[i - 1]! + levels[i]!) / 2
    const crossings: number[] = []
    for (let j = 1; j < ring.length; j++) {
      const [x1, y1] = ring[j - 1]!
      const [x2, y2] = ring[j]!
      if (y1! > lat !== y2! > lat) crossings.push(((x2! - x1!) * (lat - y1!)) / (y2! - y1!) + x1!)
    }
    crossings.sort((a, b) => a - b)
    for (let j = 0; j + 1 < crossings.length; j += 2) {
      const width = crossings[j + 1]! - crossings[j]!
      if (!best || width > best.width) best = { width, point: [(crossings[j]! + crossings[j + 1]!) / 2, lat] }
    }
  }
  if (!best) throw new Error('Boundary staging contains a ring with no area.')
  return best.point
}

/**
 * A ring that passes through one corner twice is legal in ArcGIS but refused by PostGIS. Cut there, it
 * becomes two rings with the same corners; no point moves.
 */
function splitAtRepeatedCorners(ring: Position[]): Position[][] {
  const rings: Position[][] = []
  const open: Position[] = []
  const seenAt = new Map<string, number>()
  for (const corner of ring) {
    const key = corner.slice(0, 2).join()
    const start = seenAt.get(key)
    if (start === undefined) {
      seenAt.set(key, open.length)
      open.push(corner)
      continue
    }
    const loop = [...open.slice(start), corner]
    for (const passed of open.splice(start + 1)) seenAt.delete(passed.slice(0, 2).join())
    // Fewer than three distinct corners is a line out and back, with no area.
    if (loop.length >= 4) rings.push(loop)
  }
  return rings
}

/**
 * ArcGIS Online's GeoJSON export can return a polygon's holes as separate polygons, which would put the
 * areas METRO leaves out inside it. Parts of one MultiPolygon can't overlap, so a ring inside another
 * ring is a hole, and a ring inside a hole is an island again.
 */
export function rebuildHoles(polygons: PolygonCoordinates[]): PolygonCoordinates[] {
  const rings = polygons.flat().flatMap(splitAtRepeatedCorners).map((ring) => ({ ring, area: ringSquareMiles(ring), point: interiorPoint(ring) }))
  const parentsOf = rings.map((r) => rings.filter((other) => other !== r && other.area > r.area && inRing(other.ring, ...r.point)))
  const outers = new Map<typeof rings[number], PolygonCoordinates>()
  rings.forEach((r, i) => { if (parentsOf[i]!.length % 2 === 0) outers.set(r, [r.ring]) })
  rings.forEach((r, i) => {
    const parents = parentsOf[i]!
    if (parents.length % 2 === 0) return
    const nearest = parents.reduce((a, b) => (b.area < a.area ? b : a))
    const polygon = outers.get(nearest)
    if (!polygon) throw new Error('Boundary staging contains overlapping rings.')
    polygon.push(r.ring)
  })
  return [...outers.values()]
}

/** Whether staged geometries cover a point (PostGIS answers this for real lookups). */
export function boundaryCovers(geometries: StagedBoundary['geometries'], longitude: number, latitude: number): boolean {
  return (geometries as Array<{ coordinates: PolygonCoordinates[] }>).some((geometry) =>
    geometry.coordinates.some((polygon) => inRing(polygon[0]!, longitude, latitude) && !polygon.slice(1).some((hole) => inRing(hole, longitude, latitude))))
}

/** Stages named features of an authority's official layer. Any feature that isn't listed or excluded is refused. */
export function stageAuthorityBoundaries(
  text: string,
  layer: { source_code_field: string; bodies: readonly AuthorityBody[]; excluded_features: readonly string[] },
): StagedBoundary[] {
  const bodyByFeature = new Map(layer.bodies.flatMap((body) => body.features.map((value) => [value, body.body_id] as const)))
  const found = new Set<string>()
  const byBody = new Map<string, StagedBoundary['geometries']>()
  for (const raw of readFeatures(text)) {
    const feature = raw as { type?: unknown; properties?: Record<string, unknown> | null; geometry?: unknown } | null
    if (feature?.type !== 'Feature' || !feature.properties || !validGeometry(feature.geometry)) {
      throw new Error('Boundary staging contains an invalid or unsupported polygon feature.')
    }
    const value = String(feature.properties[layer.source_code_field] ?? '').trim()
    const bodyId = bodyByFeature.get(value)
    if (!bodyId) {
      if (layer.excluded_features.includes(value)) continue
      throw new Error(`Source feature ${layer.source_code_field}=${value || '(none)'} hasn't been reviewed: list or exclude it in data/boundary-sources.yaml.`)
    }
    if (found.has(value)) throw new Error(`Source feature ${layer.source_code_field}=${value} appears twice.`)
    found.add(value)
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates
    byBody.set(bodyId, [...(byBody.get(bodyId) ?? []), { type: 'MultiPolygon', coordinates: rebuildHoles(polygons) }])
  }
  return layer.bodies.map((body) => {
    const missing = body.features.filter((value) => !found.has(value))
    if (missing.length) throw new Error(`${body.body_id}: source features missing from the file: ${missing.join(', ')}.`)
    const geometries = byBody.get(body.body_id)!
    const area = boundarySquareMiles(geometries)
    if (Math.abs(area - body.square_miles) > body.square_miles * AREA_TOLERANCE) {
      throw new Error(`${body.body_id}: area is ${area.toFixed(1)} sq mi, but the source says ${body.square_miles}. Review the layer again.`)
    }
    for (const p of body.sample_points) {
      if (boundaryCovers(geometries, p.longitude, p.latitude) !== p.inside) throw new Error(`${body.body_id}: ${p.name} should be ${p.inside ? 'inside' : 'outside'} the boundary.`)
    }
    return { body_id: body.body_id, geometries }
  })
}

export function boundarySquareMiles(geometries: StagedBoundary['geometries']): number {
  return (geometries as Array<{ coordinates: PolygonCoordinates[] }>)
    .flatMap((geometry) => geometry.coordinates)
    .reduce((sum, [outer, ...holes]) => sum + ringSquareMiles(outer!) - holes.reduce((inner, hole) => inner + ringSquareMiles(hole), 0), 0)
}
