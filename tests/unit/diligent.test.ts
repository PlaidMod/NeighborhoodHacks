import { describe, expect, it } from 'vitest';
import { createDiligentAdapter, DiligentConfigSchema, mapMeeting, parseMeetingList, portalBase, publicAgenda } from '@/lib/adapters/diligent';

// Markup and JSON shapes copied from humbleisd.diligent.community on Oct 28, 2026.
const LIST = `
<a href="/Portal/MeetingInformation.aspx?Id=379" class="meeting-type-item-title">Regular Meeting of the Board of Trustees</a>
<a class="list-link" href="/Portal/MeetingInformation.aspx?Id=379">Regular Meeting of the Board of Trustees - Oct 20 2026</a>
<a class="list-link" href="/Portal/MeetingInformation.aspx?Id=397">Special Meeting of the Board of Trustees - CANCELLED - Sep 14 2026</a>
<a class="list-link" href="/Portal/MeetingInformation.aspx?Id=379">Regular Meeting of the Board of Trustees - Oct 20 2026</a>
`;

describe('diligent', () => {
  it('lists each meeting once with its date', () => {
    expect(parseMeetingList(LIST)).toEqual([
      { id: '379', name: 'Regular Meeting of the Board of Trustees', date: '2026-10-20' },
      { id: '397', name: 'Special Meeting of the Board of Trustees - CANCELLED', date: '2026-09-14' },
    ]);
  });

  it('maps time, type and cancellation', () => {
    const [reg, cancelled] = parseMeetingList(LIST);
    const m = mapMeeting('humble_isd_board', 'humble_isd_board', 'humbleisd', reg!, { Name: reg!.name, Time: '05:00 PM' });
    expect(m).toMatchObject({ date: '2026-10-20T17:00:00-05:00', type: 'regular', status: 'scheduled' });
    expect(m.agenda_url).toBe('https://humbleisd.diligent.community/Portal/MeetingInformation.aspx?Id=379');
    expect(mapMeeting('s', 'b', 'humbleisd', cancelled!, { Time: '05:00 PM' })).toMatchObject({ type: 'special', status: 'cancelled' });
  });

  it('uses only the public HTML agenda', () => {
    expect(
      publicAgenda([
        { Type: 4, IsPublic: false, Format: 'pdf', Id: 2 },
        { Type: 1, IsPublic: true, Format: 'docx', Id: 1, Html: '<p>1. Call to order</p>' },
      ]),
    ).toEqual({ id: 1, text: '1. Call to order' });
    expect(publicAgenda([{ Type: 1, IsPublic: false, Id: 1, Html: '<p>x</p>' }])).toBeUndefined();
  });

  it('takes a subdomain or a full host on a Diligent domain, and nothing else', () => {
    expect(portalBase('humbleisd')).toBe('https://humbleisd.diligent.community');
    expect(portalBase('springfd.community.diligentoneplatform.com')).toBe('https://springfd.community.diligentoneplatform.com');
    const ok = (portal: string) => DiligentConfigSchema.safeParse({ portal }).success;
    expect(['humbleisd', 'springfd.community.diligentoneplatform.com', 'springfd.community.highbond.com'].every(ok)).toBe(true);
    expect(['example.com', 'springfd.community.highbond.com.evil.test', 'https://humbleisd', 'a/b'].some(ok)).toBe(false);
  });

  it('reads the listing from the full host', async () => {
    const seen: string[] = [];
    const fetchImpl = (async (u: string | URL | Request) => {
      seen.push(String(u));
      if (String(u).endsWith('MeetingTypeList.aspx')) return new Response('<a class="list-link" href="/Portal/MeetingInformation.aspx?Id=442">Regular Monthly Board Meeting - Dec 17 2026</a>');
      return new Response(JSON.stringify(String(u).endsWith('meetingData') ? { Name: 'Regular Monthly Board Meeting', Time: '06:30 PM' } : { Documents: [] }));
    }) as typeof fetch;
    const out = await createDiligentAdapter({ llm: null, http: { fetchImpl, sleep: async () => {} } }).run(
      { id: 'hc_esd_7', body_id: 'hc_esd_7', adapter: 'diligent', config: { portal: 'springfd.community.diligentoneplatform.com' } },
      { kind: 'rotation' },
      { from: new Date('2026-12-01T06:00:00Z'), to: new Date('2026-12-31T06:00:00Z') },
    );
    expect(seen.every((u) => u.startsWith('https://springfd.community.diligentoneplatform.com/'))).toBe(true);
    expect(out.meetings.map((m) => m.date)).toEqual(['2026-12-17T18:30:00-06:00']);
  });

  it('returns nothing in results mode', async () => {
    const out = await createDiligentAdapter({ llm: null }).run(
      { id: 's', body_id: 'b', adapter: 'diligent', config: { portal: 'humbleisd' } },
      { kind: 'results', meeting_external_ids: ['x'] },
      { from: new Date(0), to: new Date(0) },
    );
    expect(out.meetings).toEqual([]);
  });
});
