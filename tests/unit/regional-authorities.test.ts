import { describe, expect, it } from 'vitest';
import { DiscoveryConfigSchema, parseIndex, pickPerDate } from '@/lib/adapters/discover';
import { loadBodyCatalog } from '@/lib/ingest/catalog';
import { loadSources } from '@/lib/ingest/registry';
import { mergeLookupBodies } from '@/lib/lookup/merge';
import { toBody } from '@/lib/prototype/live';
import { classify } from '@/lib/rules/classify';
import { enqueueItemAlerts } from '@/lib/sms/schedule';

const IDS = ['nhcrwa', 'whcrwa', 'chcrwa', 'nfbwa', 'metro'];
const rows = loadBodyCatalog().filter((b) => IDS.includes(b.id));

describe('regional water authorities and METRO', () => {
  it('are tracked, weekly only, and set no property tax', () => {
    expect(rows.map((b) => b.id).sort()).toEqual([...IDS].sort());
    for (const b of rows) expect(b).toMatchObject({ category: 'tracked', sms_eligible: false, type: b.id === 'metro' ? 'metro' : 'water_authority' });
    for (const b of rows) expect(b.tax_set_by_body_id).toBeUndefined();
  });

  it('never queue an alert, even for items that match an alert rule', () => {
    for (const b of rows) {
      for (const title of ['Authorize issuance of revenue bonds, Series 2026', 'Order calling an election for directors']) {
        const c = classify({ title, status: 'upcoming' } as Parameters<typeof classify>[0], b);
        expect(c.tier, `${b.id}: ${title}`).toBe('weekly');
        expect(c.rule_fired).toBeDefined();
        const user = { id: 'u' } as Parameters<typeof enqueueItemAlerts>[1][number];
        expect(enqueueItemAlerts({ item_id: 'i', tier: c.tier, rule_fired: c.rule_fired, status: 'upcoming' }, [user], new Date())).toEqual([]);
      }
    }
  });

  it('are confirmed by a boundary match only', () => {
    const catalog = rows.map((b) => ({ ...b, meeting_info_url: b.meeting_info_url, operator_name: null }));
    const none = { catalog, hcadIds: [], gisIds: [], censusIds: [] };
    expect(mergeLookupBodies(none)).toEqual([]);
    const found = mergeLookupBodies({ ...none, gisIds: ['nhcrwa', 'metro'] });
    expect(found.map((b) => [b.id, b.verified, b.source_kind])).toEqual([['metro', true, 'gis'], ['nhcrwa', true, 'gis']]);
  });

  it('are labeled Regional in the app, not as a city or utility district, and stay in the local tab', () => {
    for (const b of rows) {
      const body = toBody({ body_id: b.id, body_name: b.name, body_type: b.type, sms_eligible: false, category: b.category });
      expect(body.kind).toBe('regional');
      expect(body.regional).toBeUndefined();
    }
  });

  it('read board agendas only (links as posted on the official sites, Oct-Dec 2026)', () => {
    const docs = (id: string, files: string[]) => {
      const cfg = DiscoveryConfigSchema.parse(loadSources().find((s) => s.id === id)!.config);
      const html = files.map((f) => `<a href="/wp-content/uploads/2026/12/${f}">x</a>`).join('');
      return pickPerDate(parseIndex(html, cfg.index_url, cfg).docs).docs.map((d) => [d.date, d.type]);
    };
    expect(docs('nhcrwa', ['Public-Hearing-Agenda-12-07-26.pdf', 'Agenda-12-07-26.pdf', 'Meeting-Handout-12-07-2026.pdf', 'Special-Meeting-Agenda-11-16-26.pdf', 'Supplemental-Agenda-11-16-2026.pdf', 'Minutes-11-2-26.pdf']))
      .toEqual([['2026-11-16', 'special'], ['2026-12-07', 'regular']]);
    expect(docs('whcrwa', ['Agenda-12.09.26-WHCRWA.pdf', 'Agenda-12.15.26-WHCRWA-Design.pdf', 'Agenda-10.26.26-WHCRWA-Finance.pdf', 'Agenda-10.10.26-WHCRWA-SPECIAL.pdf']))
      .toEqual([['2026-10-10', 'special'], ['2026-12-09', 'regular']]);
    expect(docs('chcrwa', ['December-2-2026-Agenda-CHCRWA.pdf', 'Agenda-November-4-2026-CHCRWA.pdf', 'Minutes-2026-10-07-Approved-CHCRWA.pdf']))
      .toEqual([['2026-11-04', 'regular'], ['2026-12-02', 'regular']]);
  });
});
