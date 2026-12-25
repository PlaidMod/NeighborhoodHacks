import { describe, expect, it } from 'vitest';
import {
  createWpDocumentLibraryAdapter,
  decodeTitle,
  findTime,
  meetingId,
  parseDocs,
  planMeetings,
  WpDocumentLibraryConfigSchema,
  type WpDocument,
} from '@/lib/adapters/wpDocumentLibrary';
import { pdfTextFromPages } from '@/lib/adapters/pdfText';

// Titles and URLs copied from porthouston.com/wp-json/wp/v2/dlp_document on Nov 10, 2026.
const up = (p: string) => `https://porthouston.com/wp-content/uploads/${p}`;
const AGENDAS: WpDocument[] = [
  { id: 1, title: { rendered: 'November 10, 2026 – Port Commission Budget Meeting (Hybrid)' }, download_url: up('2026/11/WEBSITE-POSTING-PC-MEETING-NOV-2026.pdf') },
  { id: 2, title: { rendered: 'November 10, 2026 – Port Commission Budget Meeting (Hybrid) (Public Book)' }, download_url: up('2026/11/PC-Public-Book-Nov-2026.pdf') },
  {
    id: 3,
    title: { rendered: 'November 10, 2026 &#8211; Port Commission Budget Meeting &#8211; Proposed One-Year Operating and Capital Plan and Five-Year Operating and Capital Plan' },
    download_url: up('2026/11/PHA_FiveYear_Plan_2027-2031.pdf'),
  },
  { id: 4, title: { rendered: 'Taxpayer Impact Statement' }, download_url: up('2026/11/PHA-Taxpayer-Impact-Statement-November-2025-2026.pdf') },
  { id: 5, title: { rendered: 'November 10, 2026 – Special Port Commission Meeting (Hybrid) (Public Book)' }, download_url: up('2026/11/Special-Meeting-Public-Book-Nov-2026-1.pdf') },
  { id: 6, title: { rendered: 'November 10, 2026 – Special Port Commission Meeting CANCELLED' }, download_url: up('2026/11/Cancellation-WEBSITE-POSTING-SPECIAL-MEETING.pdf') },
  { id: 7, title: { rendered: 'October 21, 2026 – Port Commission Meeting (Hybrid)' }, download_url: up('2026/10/WEBSITE-POSTING-PC-MEETING-OCT-2026-1.pdf') },
  { id: 8, title: { rendered: 'October 21, 2026 – Port Commission Meeting (Hybrid) (Public Book)' }, download_url: up('2026/10/Public-PC-Book-Oct-2026.pdf') },
];
const MINUTES: WpDocument[] = [
  { id: 9, title: { rendered: 'October 21, 2026 – Port Commission Meeting' }, download_url: up('2026/11/October-Minutes_10212026.pdf') },
];
const cfg = WpDocumentLibraryConfigSchema.parse({ site: 'https://porthouston.com', agenda_categories: [316, 318], minutes_category: 315 });
const source = { id: 'port_houston_commission', body_id: 'port_houston', adapter: 'wp_document_library' as const, config: cfg };
const NOTICE = 'NOTICE OF MEETING ... on Tuesday, November 10, 2026. A quorum of the Port Commission is intended to\nmeet at 9:15 a.m. at the Port of Houston Authority';

function stubFetch(seen: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    seen.push(url);
    if (url.includes('doc_categories=316,318')) return new Response(JSON.stringify(AGENDAS), { headers: { 'content-type': 'application/json' } });
    if (url.includes('doc_categories=315')) return new Response(JSON.stringify(MINUTES), { headers: { 'content-type': 'application/json' } });
    if (url.endsWith('.pdf')) return new Response(new Uint8Array([37, 80, 68, 70]));
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
}

describe('wp_document_library', () => {
  it('decodes WordPress title entities', () => {
    expect(decodeTitle('A &#8211; B &amp; C')).toBe('A – B & C');
  });

  it('dates documents from their titles and skips undated ones', () => {
    const { docs, undated } = parseDocs(AGENDAS, cfg);
    expect(undated).toEqual(['Taxpayer Impact Statement']);
    expect(docs.map((d) => [d.id, d.date, d.type])).toEqual([
      [1, '2026-11-10', 'regular'],
      [2, '2026-11-10', 'regular'],
      [3, '2026-11-10', 'regular'],
      [5, '2026-11-10', 'special'],
      [6, '2026-11-10', 'special'],
      [7, '2026-10-21', 'regular'],
      [8, '2026-10-21', 'regular'],
    ]);
  });

  it('picks the notice, not the public book or plans, and marks cancellations', () => {
    const plan = planMeetings(parseDocs(AGENDAS, cfg).docs, cfg);
    expect(plan.map((p) => [p.date, p.type, p.cancelled, p.agenda?.id])).toEqual([
      ['2026-10-21', 'regular', false, 7],
      ['2026-11-10', 'regular', false, 1],
      ['2026-11-10', 'special', true, undefined],
    ]);
  });

  it('reports no agenda when only backup documents are posted', () => {
    const plan = planMeetings(parseDocs([AGENDAS[1]!], cfg).docs, cfg);
    expect(plan[0]!.agenda).toBeUndefined();
  });

  it('reads the meeting time from the notice', () => {
    expect(findTime(NOTICE)).toBe('9:15 am');
    expect(findTime('no time here')).toBeUndefined();
  });

  it('builds meetings without the AI key, keeping same-day regular and special apart', async () => {
    const seen: string[] = [];
    const out = await createWpDocumentLibraryAdapter({
      llm: null,
      http: { fetchImpl: stubFetch(seen), sleep: async () => {} },
      pdfText: async () => pdfTextFromPages([NOTICE], 'h'),
    }).run(source, { kind: 'rotation' }, { from: new Date('2026-11-10T06:00:00Z'), to: new Date('2026-12-10T06:00:00Z') });
    expect(out.meetings).toEqual([
      {
        external_id: meetingId('port_houston_commission', '2026-11-10', 'regular'),
        body_id: 'port_houston',
        date: '2026-11-10T09:15:00-06:00',
        type: 'regular',
        status: 'scheduled',
        agenda_url: up('2026/11/WEBSITE-POSTING-PC-MEETING-NOV-2026.pdf'),
      },
      {
        external_id: meetingId('port_houston_commission', '2026-11-10', 'special'),
        body_id: 'port_houston',
        date: '2026-11-10T00:00:00-06:00',
        type: 'special',
        status: 'cancelled',
        agenda_url: up('2026/11/Cancellation-WEBSITE-POSTING-SPECIAL-MEETING.pdf'),
      },
    ]);
    expect(out.items).toEqual([]);
    expect(out.warnings[0]).toMatch(/^llm_unavailable/);
    // Only the notice is downloaded; the public book and plan PDFs are not.
    expect(seen.filter((u) => u.endsWith('.pdf'))).toEqual([up('2026/11/WEBSITE-POSTING-PC-MEETING-NOV-2026.pdf')]);
  });

  it('finds posted minutes for a known meeting in results mode', async () => {
    const meeting = {
      external_id: meetingId('port_houston_commission', '2026-10-21', 'regular'),
      body_id: 'port_houston',
      date: '2026-10-21T09:15:00-05:00',
      type: 'regular' as const,
      status: 'scheduled' as const,
      agenda_url: up('2026/10/WEBSITE-POSTING-PC-MEETING-OCT-2026-1.pdf'),
    };
    const item = {
      external_id: 'i1',
      meeting_external_id: meeting.external_id,
      body_id: 'port_houston',
      title: 'Approve a lease',
      status: 'awaiting_result' as const,
      amounts: [],
      attachments: [],
      contains_private_person: false,
      source_url: meeting.agenda_url,
    };
    const out = await createWpDocumentLibraryAdapter({ llm: null, now: () => new Date('2026-11-10T18:00:00Z'), http: { fetchImpl: stubFetch([]), sleep: async () => {} } }).run(
      source,
      { kind: 'results', meeting_external_ids: [meeting.external_id], known: { meetings: [meeting], items: [item] } },
      { from: new Date('2026-09-26T05:00:00Z'), to: new Date('2026-11-10T18:00:00Z') },
    );
    expect(out.warnings).toContain(`meeting ${meeting.external_id}: minutes found at ${up('2026/11/October-Minutes_10212026.pdf')}`);
  });
});
