import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { loadBodyCatalog } from '@/lib/ingest/catalog'
import { AUTHORITY_LAYERS, boundaryCovers, boundarySquareMiles, stageAuthorityBoundaries, stageHcadBoundaries, type AuthorityBody, type BoundaryMapping } from '@/lib/lookup/boundaryStaging'

const ring = [[-95.37, 29.73], [-95.36, 29.73], [-95.36, 29.74], [-95.37, 29.73]]
const feature = (Code: string, coordinates: unknown = [ring]) => ({
  type: 'Feature', properties: { Code }, geometry: { type: 'Polygon', coordinates },
})
const collection = (...features: unknown[]) => JSON.stringify({ type: 'FeatureCollection', features })
const mappings: BoundaryMapping[] = [
  { code: '001', body_id: 'hisd_board', type: 'school_board' },
  { code: '004', body_id: 'cfisd_board', type: 'school_board' },
  { code: '061', body_id: 'houston_city_council', type: 'city_council' },
]

describe('stageHcadBoundaries', () => {
  it('maps only appropriate source layer codes and converts Polygon to MultiPolygon', () => {
    const result = stageHcadBoundaries(collection(feature('001'), feature('999')), 'School', mappings)
    expect(result.boundaries).toEqual([{ body_id: 'hisd_board', geometries: [{ type: 'MultiPolygon', coordinates: [[ring]] }] }])
    expect(result.skippedFeatureCount).toBe(1)
    expect(() => stageHcadBoundaries(collection(feature('001')), 'City', mappings)).toThrow(/No HCAD boundary features/)
    expect(stageHcadBoundaries(collection(feature('048')), 'College', [{ code: '048', body_id: 'hcc_board', type: 'college_board' }]).boundaries).toHaveLength(1)
  })

  it('rejects non-WGS84, empty, open, out-of-county, and unsupported inputs', () => {
    expect(() => stageHcadBoundaries(JSON.stringify({ type: 'FeatureCollection', crs: { properties: { name: 'EPSG:2278' } }, features: [feature('001')] }), 'School', mappings)).toThrow(/EPSG:4326/)
    expect(() => stageHcadBoundaries(collection(), 'School', mappings)).toThrow(/non-empty/)
    expect(() => stageHcadBoundaries(collection(feature('001', [[[1, 2], [2, 3], [3, 4]]])), 'School', mappings)).toThrow(/invalid/)
    expect(() => stageHcadBoundaries(collection(feature('001', [[[-100, 40], [-99, 40], [-99, 41], [-100, 40]]])), 'School', mappings)).toThrow(/invalid/)
    expect(() => stageHcadBoundaries(collection({ type: 'Feature', properties: { Code: '001' }, geometry: { type: 'Point', coordinates: [-95, 29] } }), 'School', mappings)).toThrow(/invalid/)
  })

  it('reads the county water-district layers by lowercase code and keeps only mud bodies', () => {
    const water = (code: string) => ({ type: 'Feature', properties: { code, name: 'x' }, geometry: { type: 'Polygon', coordinates: [ring] } })
    const map: BoundaryMapping[] = [{ code: '189', body_id: 'hcmud_489', type: 'mud' }, ...mappings]
    const result = stageHcadBoundaries(collection(water('189'), water('489'), water('001')), 'HCAD_MUD', map)
    expect(result.boundaries.map((b) => b.body_id)).toEqual(['hcmud_489'])
    expect(result.skippedFeatureCount).toBe(2)
  })
})

describe('stageAuthorityBoundaries', () => {
  const box = (x1: number, y1: number, x2: number, y2: number) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]
  const outer = box(-95.6, 29.6, -95.2, 30)
  const hole = box(-95.5, 29.7, -95.3, 29.9)
  const island = box(-95.42, 29.78, -95.38, 29.82)
  const multi = (id: number, polygons: unknown) => ({ type: 'Feature', properties: { OBJECTID: id }, geometry: { type: 'MultiPolygon', coordinates: polygons } })
  const area = (polygons: number[][][][]) => boundarySquareMiles([{ type: 'MultiPolygon', coordinates: polygons }])
  const body = (square_miles: number, extra: Partial<AuthorityBody> = {}): AuthorityBody => ({ body_id: 'metro', features: ['1'], square_miles, sample_points: [], ...extra })
  const layer = (b: AuthorityBody, excluded_features: string[] = []) => ({ source_code_field: 'OBJECTID', bodies: [b], excluded_features })
  const trueArea = area([[outer, hole], [island]])

  it('turns excluded areas exported as separate polygons back into holes, and keeps an island inside one', () => {
    const [staged] = stageAuthorityBoundaries(collection(multi(1, [[outer], [hole], [island]])), layer(body(trueArea)))
    expect(staged!.geometries).toEqual([{ type: 'MultiPolygon', coordinates: [[outer, hole], [island]] }])
    expect(boundaryCovers(staged!.geometries, -95.55, 29.65)).toBe(true)
    expect(boundaryCovers(staged!.geometries, -95.45, 29.75)).toBe(false)
    expect(boundaryCovers(staged!.geometries, -95.4, 29.8)).toBe(true)
  })

  it('splits a ring that touches itself at a corner, which PostGIS would refuse, without moving a point', () => {
    const pinched = [[-95.4, 29.8], [-95.3, 29.7], [-95.3, 29.9], [-95.4, 29.8], [-95.5, 29.9], [-95.5, 29.7], [-95.4, 29.8]]
    const lobes = [pinched.slice(0, 4), pinched.slice(3)]
    const [staged] = stageAuthorityBoundaries(collection(multi(1, [[pinched]])), layer(body(area(lobes.map((r) => [r])))))
    expect(staged!.geometries).toEqual([{ type: 'MultiPolygon', coordinates: lobes.map((r) => [r]) }])
  })

  it('refuses an unreviewed, missing or repeated feature, a changed area and a sample point on the wrong side', () => {
    const good = multi(1, [[outer, hole], [island]])
    const run = (b: AuthorityBody, excluded: string[], ...features: unknown[]) => () => stageAuthorityBoundaries(collection(...features), layer(b, excluded))
    expect(run(body(trueArea), ['2'], good, multi(2, [[outer]]))).not.toThrow()
    expect(run(body(trueArea), [], good, multi(2, [[outer]]))).toThrow(/hasn't been reviewed/)
    expect(run(body(trueArea, { features: ['1', '3'] }), [], good)).toThrow(/missing from the file: 3/)
    expect(run(body(trueArea), [], good, good)).toThrow(/appears twice/)
    expect(run(body(trueArea * 1.05), [], good)).toThrow(/Review the layer again/)
    const point = { name: 'Excluded city hall', longitude: -95.45, latitude: 29.75, inside: true }
    expect(run(body(trueArea, { sample_points: [point] }), [], good)).toThrow(/should be inside/)
  })

  it('has one reviewed layer entry for each of the five bodies, with points inside and outside', () => {
    type Layer = { name: string; allowed_body_types: string[]; bodies?: AuthorityBody[]; excluded_features?: string[] }
    const layers = (parse(readFileSync('data/boundary-sources.yaml', 'utf8')) as { layers: Layer[] }[]).flatMap((s) => s.layers).filter((l) => (AUTHORITY_LAYERS as readonly string[]).includes(l.name))
    const types = new Map(loadBodyCatalog().map((b) => [b.id, b.type as string]))
    expect(layers.flatMap((l) => l.bodies!.map((b) => b.body_id)).sort()).toEqual(['chcrwa', 'metro', 'nfbwa', 'nhcrwa', 'whcrwa'])
    for (const l of layers) for (const b of l.bodies!) {
      expect(l.allowed_body_types, b.body_id).toContain(types.get(b.body_id))
      expect(new Set(b.sample_points.map((p) => p.inside)), b.body_id).toEqual(new Set([true, false]))
    }
    // West Harris features that aren't on the authority's own boundary map.
    expect(layers.find((l) => l.name === 'HGSD_WaterAuthorities')!.excluded_features).toEqual(['38', '39', '42'])
    expect(layers.find((l) => l.name === 'METRO_Service_Area')!.bodies![0]!.sample_points.filter((p) => !p.inside).map((p) => p.name)).toContain('Pasadena City Hall (not a member)')
  })
})
