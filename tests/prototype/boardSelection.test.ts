import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { boardChoice } from '@/lib/boardSelection'
import { loadBodyCatalog } from '@/lib/ingest/catalog'
import { STATIC_BODIES } from '@/lib/prototype/bodies'
import { toBody } from '@/lib/prototype/live'

const tracked = loadBodyCatalog().filter((b) => b.category === 'tracked')

describe('how each board is chosen (/app/districts/[id])', () => {
  it("agrees with each catalog row's verified text", () => {
    for (const b of tracked) {
      const text = b.elected_or_appointed
      const choice = boardChoice(b.id)
      if (/not loaded/.test(text)) expect(choice, b.id).toBe('unknown')
      else if (b.type === 'esd') expect(choice, b.id).toBe('varies')
      else if (b.id === 'flood_control') expect(choice).toBe('commissionersCourt')
      else if (b.id === 'hcad') expect(choice).toBe('mixed')
      else if (choice === 'elected') expect(text, b.id).toMatch(/elected/i)
      else {
        expect(choice, b.id).toBe('appointed')
        expect(text, b.id).toMatch(/appointed|not by a public vote/i)
      }
    }
  })

  it('knows every demo body, and never calls an elected one appointed', () => {
    for (const id of ['nhcrwa', 'san_jacinto_college_board', 'sanjac', 'commissioners_court']) expect(boardChoice(id)).toBe('elected')
    for (const b of Object.values(STATIC_BODIES)) if (!b.lastTurnout) expect(boardChoice(b.id), b.id).not.toBe('unknown')
    expect(boardChoice('constructor')).toBe('unknown')
  })

  it("shows the catalog's selection line for a body with no demo description", () => {
    const b = toBody({ body_id: 'nhcrwa', body_name: 'NHCRWA', body_type: 'water_authority', sms_eligible: false, elected_or_appointed: 'Five directors elected by voting district' })
    expect(b.selection).toBe('Five directors elected by voting district')
  })

  it('has the text in both languages and none hard-coded on the page', () => {
    const page = readFileSync('app/(prototype)/app/districts/[id]/page.tsx', 'utf8')
    expect(page).not.toMatch(/appointed, not elected|No election to vote in/)
    for (const lang of ['en', 'es']) {
      const text = JSON.parse(readFileSync(`messages/${lang}.json`, 'utf8')).AppBoardChoice
      for (const choice of ['title', 'elected', 'appointed', 'mixed', 'varies', 'commissionersCourt', 'unknown']) expect(text[choice], `${lang}.${choice}`).toBeTruthy()
    }
  })
})
