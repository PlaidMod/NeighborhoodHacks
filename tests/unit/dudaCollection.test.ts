import { describe, expect, it } from 'vitest';
import {
  createDudaCollectionAdapter,
  DudaCollectionConfigSchema,
  feedUrl,
  meetingId,
  parseRecords,
  planMeetings,
  usDate,
  type DudaRecord,
} from '@/lib/adapters/dudaCollection';
import { pdfTextFromPages } from '@/lib/adapters/pdfText';
import { loadSources } from '@/lib/ingest/registry';

// Records copied (fewer fields) from the ESD 4, 14 and 16 feeds on Dec 22, 2026; the private one is made up.
const cdn = (p: string) => `https://cdn.online-assests.com/document/${p}`;
const rec = (DocumentType: number, DateOfMeeting: string, MeetingLabel: string, path: string, more: object = {}): DudaRecord => ({
  data: { DocumentType, DateOfMeeting, MeetingLabel, Title: path.split('/').pop()!, PdfUrl: cdn(path), Year: DateOfMeeting.slice(-4), Private: false, ...more },
});
const PAGE_0: DudaRecord[] = [
  rec(1, '10/12/2026', 'Regular Meeting', '6363/meeting_agenda/agenda_esd16_2026_10_12.pdf'),
  rec(1, '10/02/2026', 'Special Meeting', '6363/meeting_agenda/agenda_esd16_2026_10_02_bill_pay.pdf'),
  rec(1, '09/28/2026', 'Regular Meeting', '6363/meeting_agenda/agenda_esd16_2026_09_28_amended.pdf'),
  rec(2, '09/28/2026', 'Regular Meeting', '6363/meeting_minutes/agenda_esd16_2026_09_28_cancellation.pdf'),
  rec(1, '09/14/2026', 'Regular Meeting - Cancelled', '6363/meeting_agenda/agenda_esd16_2026_09_14_a.pdf'),
  rec(5, '09/16/2026', 'Order of Cancellation', '6363/general/order_of_cancellation.pdf'),
  rec(1, '10/20/2026', 'Regular Meeting', '6363/meeting_agenda/private.pdf', { Private: true }),
];
const PAGE_1: DudaRecord[] = [
  rec(2, '10/12/2026', 'Regular Meeting', '6363/meeting_minutes/minutes_2026_10_12_esd16.pdf'),
  rec(1, '09/09/2026', 'Regular Meeting', '6474/meeting_agenda/agenda_esd4_09_09_24.pdf', { Year: '2024' }),
  rec(1, '08/24/2026', 'Public Hearing', '6386/meeting_agenda/agenda_08_24_26_hcesd14_public_hearing.pdf'),
  rec(1, '08/24/2026', 'Regular Meeting', '6386/meeting_agenda/agenda_08_24_26_hcesd14.pdf'),
];
const SITE = 'https://www.hcesd16.org';
const cfg = DudaCollectionConfigSchema.parse({ site: SITE, site_alias: '524eacc1' });
const source = { id: 'hc_esd_16', body_id: 'hc_esd_16', adapter: 'duda_collection' as const, config: cfg };
const NOTICE = 'Notice is hereby given that Harris County Emergency Services District No. 16 will hold a public meeting at 4:00 p.m., at';

function stubFetch(seen: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    seen.push(url);
    const page = url.match(/pageNumber=(\d+)$/)?.[1];
    if (page) return new Response(JSON.stringify({ page: { pageNumber: +page, totalPages: 2 }, values: page === '0' ? PAGE_0 : PAGE_1 }));
    if (url.endsWith('.pdf')) return new Response(new Uint8Array([37, 80, 68, 70]));
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
}
const adapter = (seen: string[] = []) =>
  createDudaCollectionAdapter({
    llm: null,
    now: () => new Date('2026-12-22T18:00:00Z'),
    http: { fetchImpl: stubFetch(seen), sleep: async () => {} },
    pdfText: async () => pdfTextFromPages([NOTICE], 'h'),
  });
const FALL = { from: new Date('2026-09-01T05:00:00Z'), to: new Date('2026-12-31T06:00:00Z') };

describe('duda_collection', () => {
  it('reads US dates and rejects impossible ones', () => {
    expect(usDate('11/09/2026')).toBe('2026-11-09');
    expect(usDate('9/8/2026')).toBe('2026-09-08');
    expect(usDate('02/30/2026')).toBeNull();
    expect(usDate('November 2026')).toBeNull();
    expect(usDate(undefined)).toBeNull();
  });

  it('keeps public agendas and minutes, not private or general documents', () => {
    const { docs } = parseRecords(PAGE_0, cfg);
    expect(docs).toHaveLength(5);
    expect(docs.some((d) => /private|order_of/.test(d.url))).toBe(false);
  });

  it('does not use a date that the record files under another year', () => {
    const { docs, conflicts } = parseRecords(PAGE_1, cfg);
    expect(docs.some((d) => d.date === '2026-09-09')).toBe(false);
    expect(conflicts).toEqual([{ url: cdn('6474/meeting_agenda/agenda_esd4_09_09_24.pdf'), date: '2026-09-09', year: '2024' }]);
  });

  it('cancels a meeting whose cancellation notice is filed as minutes, or whose label says so', () => {
    const plan = planMeetings(parseRecords(PAGE_0, cfg).docs);
    expect(plan.map((p) => [p.date, p.type, p.cancelled])).toEqual([
      ['2026-09-14', 'regular', true],
      ['2026-09-28', 'regular', true],
      ['2026-10-02', 'special', false],
      ['2026-10-12', 'regular', false],
    ]);
    expect(plan[1]!.doc.url).toMatch(/09_28_cancellation\.pdf$/);
  });

  it('keeps a same-day hearing and regular meeting apart, and lists no meeting for minutes alone', () => {
    const plan = planMeetings(parseRecords(PAGE_1, cfg).docs);
    expect(plan.map((p) => [p.date, p.meeting])).toEqual([
      ['2026-08-24', 'public hearing'],
      ['2026-08-24', 'regular meeting'],
    ]);
  });

  it('takes the amended agenda, whichever is listed first', () => {
    const amended = rec(1, '11/12/2024', 'Regular Meeting - Amended', '6363/meeting_agenda/agenda_esd16_2024_11_12_amended.pdf');
    const original = rec(1, '11/12/2024', 'Regular Meeting - Minutes Under Amended Meeting', '6363/meeting_agenda/agenda_esd16_2024_11_12.pdf');
    // The original's label also says "Amended", so the file name decides.
    for (const list of [[amended, original], [original, amended]]) {
      const plan = planMeetings(parseRecords(list, cfg).docs);
      expect(plan).toHaveLength(1);
      expect(plan[0]!.doc.url).toMatch(/_amended\.pdf$/);
    }
  });

  it('reads every feed page and builds meetings in Chicago time without the AI key', async () => {
    const seen: string[] = [];
    const out = await adapter(seen).run(source, { kind: 'rotation' }, FALL);
    expect(seen.slice(0, 2)).toEqual([feedUrl(SITE, '524eacc1', 0), feedUrl(SITE, '524eacc1', 1)]);
    expect(out.meetings.map((m) => [m.date, m.type, m.status])).toEqual([
      ['2026-09-14T00:00:00-05:00', 'regular', 'cancelled'],
      ['2026-09-28T00:00:00-05:00', 'regular', 'cancelled'],
      ['2026-10-02T16:00:00-05:00', 'special', 'scheduled'],
      ['2026-10-12T16:00:00-05:00', 'regular', 'scheduled'],
    ]);
    expect(out.meetings[3]!.external_id).toBe(meetingId('hc_esd_16', '2026-10-12', 'regular meeting'));
    expect(out.items).toEqual([]);
    expect(out.warnings).toEqual([
      expect.stringMatching(/agenda_esd4_09_09_24\.pdf: dated 2026-09-09 but filed under 2024; skipped$/),
      expect.stringMatching(/^llm_unavailable/),
    ]);
    // Cancelled meetings' PDFs aren't downloaded.
    expect(seen.filter((u) => u.endsWith('.pdf'))).toHaveLength(2);
  });

  it('uses the winter offset after the clocks change', async () => {
    const nov = rec(1, '11/09/2026', 'Regular Meeting', '6363/meeting_agenda/agenda_esd16_2026_11_09.pdf');
    const fetchImpl = (async (u: string | URL | Request) =>
      String(u).endsWith('.pdf') ? new Response(new Uint8Array([37])) : new Response(JSON.stringify({ values: [nov] }))) as typeof fetch;
    const out = await createDudaCollectionAdapter({ llm: null, http: { fetchImpl, sleep: async () => {} }, pdfText: async () => pdfTextFromPages([NOTICE], 'h') }).run(
      source,
      { kind: 'rotation' },
      FALL,
    );
    expect(out.meetings[0]!.date).toBe('2026-11-09T16:00:00-06:00');
  });

  it('stops at max_pages with a warning', async () => {
    const out = await adapter().run({ ...source, config: { ...cfg, max_pages: 1 } }, { kind: 'rotation' }, FALL);
    expect(out.warnings).toContain('hc_esd_16: stopped after 1 feed pages');
  });

  it('finds posted minutes for a known meeting in results mode', async () => {
    const meeting = {
      external_id: meetingId('hc_esd_16', '2026-10-12', 'regular meeting'),
      body_id: 'hc_esd_16',
      date: '2026-10-12T16:00:00-05:00',
      type: 'regular' as const,
      status: 'scheduled' as const,
      agenda_url: cdn('6363/meeting_agenda/agenda_esd16_2026_10_12.pdf'),
    };
    const item = {
      external_id: 'i1',
      meeting_external_id: meeting.external_id,
      body_id: 'hc_esd_16',
      title: 'Approve a contract',
      status: 'awaiting_result' as const,
      amounts: [],
      attachments: [],
      contains_private_person: false,
      source_url: meeting.agenda_url,
    };
    const out = await adapter().run(source, { kind: 'results', meeting_external_ids: [meeting.external_id], known: { meetings: [meeting], items: [item] } }, FALL);
    expect(out.warnings).toContain(`meeting ${meeting.external_id}: minutes found at ${cdn('6363/meeting_minutes/minutes_2026_10_12_esd16.pdf')}`);
  });

  it('every duda_collection source has a valid config', () => {
    const duda = loadSources().filter((s) => s.adapter === 'duda_collection');
    expect(duda).toHaveLength(11);
    for (const s of duda) expect(() => DudaCollectionConfigSchema.parse(s.config)).not.toThrow();
  });
});
