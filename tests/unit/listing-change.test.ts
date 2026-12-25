import { DateTime } from 'luxon';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmClient } from '@/lib/adapters/gemini';
import { createLlmExtractAdapter } from '@/lib/adapters/llmExtract';
import { pdfTextFromPages } from '@/lib/adapters/pdfText';
import type { SourceConfig } from '@/lib/adapters/types';
import { sha1 } from '@/lib/ingest/hash';
import { createMemoryStore, type MemoryStore } from '@/lib/ingest/memoryStore';
import { ZONE } from '@/lib/ingest/normalize';
import { runIngest, type IngestClassifier } from '@/lib/ingest/run';
import { seedAll } from '@/lib/ingest/seed';
import { read } from '../golden/llm-extract/fixtures';

// A district changes its agenda line ("| Cancelled", "Special:") without touching the PDF. The agenda isn't
// read again, but the stored meeting must follow the listing. Real runIngest, llm_extract adapter and alert
// queries; only the web, the model and the database client are stand-ins.

const state = vi.hoisted(() => ({ store: null as MemoryStore | null }));

/** Just enough of the Supabase client for supabaseAlertsStore's two item queries, over the in-memory tables. */
vi.mock('@/lib/db', () => ({
  db: () => ({
    from(table: 'items' | 'bodies') {
      const tables = state.store!.tables;
      let rows: Record<string, unknown>[] =
        table === 'items' ? tables.items.map((i) => ({ ...i, meeting: tables.meetings.find((m) => m.id === i.meeting_id) })) : [...tables[table]];
      const get = (row: Record<string, unknown>, path: string) => path.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], row);
      const keep = (test: (v: unknown) => boolean) => (path: string) => {
        rows = rows.filter((r) => test(get(r, path)));
        return query;
      };
      const query = {
        select: () => query,
        eq: (p: string, v: unknown) => keep((x) => x === v)(p),
        is: (p: string, v: null) => keep((x) => (x ?? null) === v)(p),
        in: (p: string, v: unknown[]) => keep((x) => v.includes(x))(p),
        gt: (p: string, v: string) => keep((x) => Date.parse(x as string) > Date.parse(v))(p),
        limit: () => query,
        then: (done: (r: { data: unknown; error: null }) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
      };
      return query;
    },
  }),
}));

import { supabaseAlertsStore } from '@/lib/sms/job';

const NOW = new Date('2026-10-18T12:00:00-05:00');
const DAY = '2026-10-19';
const INDEX = 'https://district.test/meetings/';
const PDF = 'https://district.test/agenda.pdf';
const RULES = 'Sign in before the meeting to speak.';
const PLAIN = sha1(`hcmud_489${DAY}`);
const OWN = sha1(`hcmud_489${DAY}:special`);
const source: SourceConfig = {
  id: 'hcmud_489',
  body_id: 'hcmud_489',
  adapter: 'llm_extract',
  config: { index_url: INDEX, link_pattern: '(?i)^agenda$', match_link_text: true, date_from: 'line_text', meeting_type_from_text: { special: '(?i)special' } },
};
const line = (label: string, after = '', url = PDF) => `<p>${DAY} – ${label} <a href="${url}">Agenda</a>${after}</p>`;
const pages = read('mud489-2026-10-19/source.txt').split('\f');
const output = read('mud489-2026-10-19/gemini_output.json');
const sms: IngestClassifier = () => ({ item_type: 'other', tier: 'sms', rule_fired: 'tax_rate' });

let store: MemoryStore;
let reads = 0;

/** One rotation run against a listing. `files` overrides what a PDF address returns: other bytes, or null for a 404. */
async function run(html: string, opts: { files?: Record<string, string | null>; reply?: string; maxLlmDocs?: number } = {}) {
  const fetchImpl = (async (u: string | URL | Request) => {
    const url = String(u);
    if (url === INDEX) return new Response(html);
    const body = opts.files && url in opts.files ? opts.files[url]! : `%PDF ${url}`;
    return body === null ? new Response('gone', { status: 404 }) : new Response(body);
  }) as typeof fetch;
  const llm: LlmClient = {
    async generateJson() {
      reads++;
      return opts.reply ?? output;
    },
  };
  const adapter = createLlmExtractAdapter({
    http: { fetchImpl, sleep: async () => {} },
    now: () => NOW,
    llm,
    models: { extract: 'flash', fallback: 'flash' },
    pdfText: async (b) => pdfTextFromPages(pages, sha1(String(b.length))),
  });
  store.resetWrites();
  reads = 0;
  const window = { from: DateTime.fromISO('2026-10-18', { zone: ZONE }).toJSDate(), to: DateTime.fromISO('2026-11-17', { zone: ZONE }).toJSDate() };
  return runIngest({ store, source, mode: { kind: 'rotation' }, window, adapter, classify: sms, now: () => NOW, maxLlmDocs: opts.maxLlmDocs });
}

const meeting = () => {
  expect(store.tables.meetings).toHaveLength(1);
  return store.tables.meetings[0]!;
};
const alertable = async () => (await supabaseAlertsStore.textableItems(NOW)).map((i) => i.item_id).sort();
const itemIds = () => store.tables.items.map((i) => i.id).sort();

beforeEach(async () => {
  store = createMemoryStore();
  state.store = store;
  await seedAll(store, [source]);
  await run(line('Regular:'));
  // What the database holds after a teammate approves the items; Postgres returns times in UTC.
  for (const i of store.tables.items) i.review_status = 'approved';
  Object.assign(store.tables.meetings[0]!, { date: '2026-10-19T16:00:00+00:00', comment_rules_text: RULES });
});

describe('a listing change beside an unchanged agenda', () => {
  it('starts from a stored 11 a.m. regular meeting whose items can alert', async () => {
    expect(meeting()).toMatchObject({ external_id: PLAIN, status: 'scheduled', type: 'regular' });
    expect(store.tables.items.length).toBeGreaterThan(30);
    expect(await alertable()).toEqual(itemIds());
    const again = await run(line('Regular:'));
    expect([reads, again.meetings, store.writes.filter((w) => w.table !== 'sources')]).toEqual([0, { inserted: 0, updated: 0, unchanged: 0, moved: 0 }, []]);
  });

  it('cancels the stored meeting, keeps its time, comment rules and items, and stops its alerts', async () => {
    const before = { meeting: { ...meeting() }, items: structuredClone(store.tables.items) };
    const report = await run(line('Regular:', ' | Cancelled'));
    expect([reads, report.meetings]).toEqual([0, { inserted: 0, updated: 1, unchanged: 0, moved: 0 }]);
    expect(meeting()).toMatchObject({ id: before.meeting.id, external_id: PLAIN, status: 'cancelled', type: 'regular', comment_rules_text: RULES, previous_date: null, agenda_url: PDF });
    expect(Date.parse(meeting().date)).toBe(Date.parse(before.meeting.date));
    expect(store.tables.items).toEqual(before.items);
    expect(await alertable()).toEqual([]);
    // Alerts already in the queue lose their context, so the job drops them.
    expect(await supabaseAlertsStore.itemContext(itemIds())).toEqual({});
    // Settled: the next run writes nothing.
    await run(line('Regular:', ' | Cancelled'));
    expect(store.writes.filter((w) => w.table !== 'sources')).toEqual([]);
  });

  it('un-cancels it when the listing drops the word, with the items alerting again', async () => {
    await run(line('Regular:', ' | Cancelled'));
    await run(line('Regular:'));
    expect(reads).toBe(0);
    expect(meeting()).toMatchObject({ external_id: PLAIN, status: 'scheduled', type: 'regular', comment_rules_text: RULES, previous_date: null });
    expect(Date.parse(meeting().date)).toBe(Date.parse('2026-10-19T16:00:00Z'));
    expect(await alertable()).toEqual(itemIds());
    expect(Object.keys(await supabaseAlertsStore.itemContext(itemIds()))).toHaveLength(itemIds().length);
  });

  it('follows a regular/special relabel both ways under the same ID, and ignores a listing that names no type', async () => {
    await run(line('Special:'));
    expect([reads, meeting().external_id, meeting().type]).toEqual([0, PLAIN, 'special']);
    await run(line(''));
    expect([reads, meeting().type]).toEqual([0, 'special']);
    await run(line('Regular:'));
    expect([reads, meeting().external_id, meeting().type, meeting().comment_rules_text]).toEqual([0, PLAIN, 'regular', RULES]);
    expect(Date.parse(meeting().date)).toBe(Date.parse('2026-10-19T16:00:00Z'));
  });

  it("keeps a special meeting's own ID when the listing relabels it regular", async () => {
    Object.assign(store.tables.meetings[0]!, { external_id: OWN, type: 'special' });
    await run(line('Regular:'));
    expect([reads, meeting().external_id, meeting().type]).toEqual([0, OWN, 'regular']);
  });

  it('applies the cancellation when the agenda is taken down or its read is deferred', async () => {
    await run(line('Regular:', ' | Cancelled'), { files: { [PDF]: null } });
    expect(meeting()).toMatchObject({ status: 'cancelled', comment_rules_text: RULES, agenda_url: PDF });

    await run(line('Regular:'));
    const earlier = 'https://district.test/oct18.pdf';
    const listing = `<p>2026-10-18 – Regular: <a href="${earlier}">Agenda</a></p>${line('Regular:', ' | Cancelled')}`;
    const report = await run(listing, { maxLlmDocs: 1 });
    expect([reads, report.warning_text.filter((w) => w.startsWith('deferred')).length]).toEqual([1, 1]);
    expect(store.tables.meetings.find((m) => m.external_id === PLAIN)).toMatchObject({ status: 'cancelled', comment_rules_text: RULES });
  });

  it('a cancellation posted as its own file keeps the stored time and rules, and removing it restores the meeting', async () => {
    const notice = 'https://district.test/notice-cancelled.pdf';
    const reply = JSON.stringify({ meeting: { date: DAY, type: 'regular' }, items: [] });
    const both = line('Regular:', '', notice) + line('Regular:');
    const report = await run(both, { reply });
    expect(report.meetings.moved).toBe(0);
    expect(meeting()).toMatchObject({ external_id: PLAIN, status: 'cancelled', comment_rules_text: RULES, agenda_url: notice });
    expect(Date.parse(meeting().date)).toBe(Date.parse('2026-10-19T16:00:00Z'));
    expect(await alertable()).toEqual([]);

    await run(line('Regular:'));
    expect([reads, meeting().status, meeting().agenda_url]).toEqual([0, 'scheduled', PDF]);
    expect(await alertable()).toEqual(itemIds());
  });
});
