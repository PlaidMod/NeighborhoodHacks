import { describe, expect, it } from 'vitest'
import { buildWeekly } from '@/lib/weekly/build'

describe('buildWeekly with regional coming-soon bodies', () => {
  it('leaves them out of the intro count and the at-a-glance list', () => {
    const ed = buildWeekly({
      items: [],
      bodies: [
        { body_id: 'houston_city_council', body_name: 'Houston City Council', category: 'tracked' },
        { body_id: 'tceq', body_name: 'TCEQ', category: 'regional_coming_soon' },
      ],
      stakes: [],
      now: new Date('2026-11-10T12:00:00Z'),
      lang: 'en',
    })
    expect(ed.intro).toContain('your 1 local government')
    expect(ed.bodiesAtAGlance).toEqual([{ body_id: 'houston_city_council', body_name: 'Houston City Council', upcoming: 0 }])
  })
})
