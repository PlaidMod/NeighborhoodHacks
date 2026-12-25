import { z } from 'zod';
import type { Adapter, AdapterResult, Meeting, SourceConfig } from './types';
import { getBytes, getJson, PDF_TIMEOUT_MS, type HttpOptions } from './http';
import { inWindow, toRegExp } from './discover';
import { geminiFromEnv, modelsFromEnv, type GeminiModels, type LlmClient } from './gemini';
import { extractDocument } from './llmExtract';
import { getPdfText, type PdfText } from './pdfText';
import { runMinutesResults } from './minutes';
import { findTime } from './wpDocumentLibrary';
import { documentContentHash, sha1 } from '@/lib/ingest/hash';
import { toChicagoIso } from '@/lib/ingest/normalize';

// Duda "Document" collection adapter. Used by eleven Harris County ESDs (3, 4, 5, 13, 14, 15, 16, 21,
// 25, 75, 80) whose sites share one vendor: the meetings page fills in its "View Agenda" links with
// JavaScript, so llm_extract sees no PDFs. The page's own script reads a public JSON feed
// (inspected 2026-11-11):
//   https://<site>/rts/collections/public/<site_alias>/runtime/collection/Document/query-data?pageNumber=<n>
//   -> { page: { pageSize: 100, pageNumber, totalPages }, values: [{ data: { Title, DocumentType,
//        PdfUrl, MeetingLabel: "Regular Meeting", DateOfMeeting: "11/09/2026", Year: "2026", Private } }] }
// DocumentType 1 = agenda, 2 = minutes (also 3 budget, 4 packet, 5 general). Pages aren't sorted.
// Quirks seen in the feeds (2026-12-22):
//   - ESD 16 files some cancellation notices as minutes, beside an agenda still labeled "Regular Meeting".
//   - One day can have several meetings with their own agendas ("Public Hearing" and "Regular Meeting").
//   - ESD 4 has a 2024 agenda whose DateOfMeeting says 2026; its Year field still says 2024.
// `site_alias` is the `SiteAlias` value in the site's HTML.

export const DudaCollectionConfigSchema = z
  .object({
    site: z.string().url(),
    site_alias: z.string().regex(/^[0-9a-f]{8}$/),
    special_pattern: z.string().default('(?i)special|emergency'),
    cancelled_pattern: z.string().default('(?i)cancel+(?:ed|ation)'),
    default_time: z.string().optional(),
    /** Safety stop for the page loop. */
    max_pages: z.number().int().min(1).max(20).default(10),
  })
  .loose();
export type DudaCollectionConfig = z.infer<typeof DudaCollectionConfigSchema>;

export const DOC_AGENDA = 1;
export const DOC_MINUTES = 2;

export type DudaRecord = {
  data?: { Title?: string; DocumentType?: number; PdfUrl?: string; MeetingLabel?: string; DateOfMeeting?: string; Year?: string | number; Private?: boolean };
};
export type DudaPage = { page?: { pageNumber?: number; totalPages?: number }; values?: DudaRecord[] };

export type DudaDoc = {
  title: string;
  label: string;
  /** Which of the day's meetings this belongs to: the label without its " - Cancelled" or " - Amended" part. */
  meeting: string;
  url: string;
  date: string;
  type: 'regular' | 'special';
  kind: number;
  cancelled: boolean;
};

export type PlannedMeeting = { date: string; meeting: string; type: 'regular' | 'special'; cancelled: boolean; doc: DudaDoc };

export const feedUrl = (site: string, alias: string, page: number) =>
  `${site.replace(/\/$/, '')}/rts/collections/public/${alias}/runtime/collection/Document/query-data?pageNumber=${page}`;

/** "11/09/2026" -> "2026-11-09"; null if not a real date. */
export function usDate(s: string | undefined): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s?.trim() ?? '');
  if (!m) return null;
  const [mo, d, y] = [+m[1]!, +m[2]!, +m[3]!];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Public agenda or minutes documents with a meeting date. A date whose year the record contradicts is not used. */
export function parseRecords(
  records: DudaRecord[],
  cfg: Pick<DudaCollectionConfig, 'special_pattern' | 'cancelled_pattern'>,
): { docs: DudaDoc[]; conflicts: { url: string; date: string; year: string }[] } {
  const special = toRegExp(cfg.special_pattern);
  const cancelled = toRegExp(cfg.cancelled_pattern);
  const docs: DudaDoc[] = [];
  const conflicts: { url: string; date: string; year: string }[] = [];
  for (const r of records) {
    const d = r.data;
    if (!d || d.Private || (d.DocumentType !== DOC_AGENDA && d.DocumentType !== DOC_MINUTES)) continue;
    const date = usDate(d.DateOfMeeting);
    const url = d.PdfUrl?.trim();
    if (!date || !url) continue;
    const year = String(d.Year ?? '').trim();
    if (/^\d{4}$/.test(year) && year !== date.slice(0, 4)) {
      conflicts.push({ url, date, year });
      continue;
    }
    const label = (d.MeetingLabel ?? '').trim();
    const title = (d.Title ?? '').trim();
    const text = `${label} ${title}`;
    const type = special.test(text) ? 'special' : 'regular';
    const meeting = label.split(/\s+-\s+/)[0]!.toLowerCase() || `${type} meeting`;
    docs.push({ title, label, meeting, url, date, type, kind: d.DocumentType, cancelled: cancelled.test(text) });
  }
  return { docs, conflicts };
}

export const meetingId = (sourceId: string, date: string, meeting: string) => sha1(`${sourceId}:${date}:${meeting}`);

const AMENDED = /amend|revis|updat/i;

/**
 * One entry per meeting (date + label). A cancellation notice cancels it, whichever slot it was
 * filed in; otherwise an amended agenda beats the original, then the last one listed wins.
 */
export function planMeetings(docs: DudaDoc[]): PlannedMeeting[] {
  const groups = new Map<string, DudaDoc[]>();
  for (const d of docs) {
    const key = `${d.date}|${d.meeting}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  const out: PlannedMeeting[] = [];
  for (const g of groups.values()) {
    const agendas = g.filter((d) => d.kind === DOC_AGENDA && !d.cancelled);
    const notice = g.findLast((d) => d.cancelled);
    const doc = notice ?? agendas.findLast((d) => AMENDED.test(d.title)) ?? agendas.findLast((d) => AMENDED.test(d.label)) ?? agendas.at(-1);
    if (!doc) continue; // minutes only
    out.push({ date: doc.date, meeting: doc.meeting, type: g.some((d) => d.type === 'special') ? 'special' : 'regular', cancelled: !!notice, doc });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.meeting.localeCompare(b.meeting));
}

export function toMeeting(sourceId: string, bodyId: string, p: PlannedMeeting, time?: string): Meeting {
  return {
    external_id: meetingId(sourceId, p.date, p.meeting),
    body_id: bodyId,
    date: toChicagoIso(p.date, time),
    type: p.type,
    status: p.cancelled ? 'cancelled' : 'scheduled',
    agenda_url: p.doc.url,
  };
}

export type DudaCollectionDeps = {
  http?: HttpOptions;
  now?: () => Date;
  /** null = no key (items are skipped with a warning). Default: geminiFromEnv() at run time. */
  llm?: LlmClient | null;
  models?: GeminiModels;
  pdfText?: (bytes: Uint8Array) => Promise<PdfText>;
};

export function createDudaCollectionAdapter(deps: DudaCollectionDeps = {}): Adapter {
  return {
    async run(source: SourceConfig, mode, window, prev): Promise<AdapterResult> {
      const result: AdapterResult = { meetings: [], items: [], documents: [], result_updates: [], warnings: [] };
      const cfg = DudaCollectionConfigSchema.parse(source.config);
      const bodyId = source.body_id ?? source.id;
      const now = (deps.now ?? (() => new Date()))();
      const llm = deps.llm === undefined ? geminiFromEnv() : deps.llm;
      const models = deps.models ?? modelsFromEnv();
      const pdfText = deps.pdfText ?? getPdfText;
      const http = { timeoutMs: PDF_TIMEOUT_MS, ...deps.http };
      const stamp = () => new Date().toISOString();

      const records: DudaRecord[] = [];
      for (let page = 0; page < cfg.max_pages; page++) {
        const url = feedUrl(cfg.site, cfg.site_alias, page);
        const raw = await getJson<DudaPage>(url, deps.http);
        const json = JSON.stringify(raw);
        result.documents.push({ url, fetched_at: stamp(), content_hash: documentContentHash(json), raw: json, kind: 'json' });
        records.push(...(raw.values ?? []));
        if (page + 1 >= (raw.page?.totalPages ?? 1)) break;
        if (page + 1 === cfg.max_pages) result.warnings.push(`${source.id}: stopped after ${cfg.max_pages} feed pages`);
      }
      const { docs, conflicts } = parseRecords(records, cfg);
      for (const c of conflicts) {
        if (inWindow(c, window)) result.warnings.push(`${c.url}: dated ${c.date} but filed under ${c.year}; skipped`);
      }

      if (mode.kind === 'results') {
        // Step 10 (D22): outcomes from posted minutes, matched to known meetings by date and label.
        const known = mode.known ?? { meetings: [], items: [] };
        const meetings = mode.meeting_external_ids.flatMap((id) => {
          const m = known.meetings.find((x) => x.external_id === id);
          if (!m) result.warnings.push(`meeting ${id}: not in the known meetings; skipped`);
          return m ? [m] : [];
        });
        const minutes = docs.filter((d) => d.kind === DOC_MINUTES && !d.cancelled);
        const withUrls = meetings.map((m) => {
          if (m.minutes_url) return m;
          const hit = minutes.find((d) => meetingId(source.id, d.date, d.meeting) === m.external_id);
          return hit ? { ...m, minutes_url: hit.url } : m;
        });
        const out = await runMinutesResults({
          meetings: withUrls,
          items: known.items,
          tolerance_days: 0,
          window: { from: window.from, to: new Date(Math.min(window.to.getTime(), now.getTime())) },
          llm,
          models,
          http,
          pdfText,
        });
        result.documents.push(...out.documents);
        result.result_updates.push(...out.updates);
        result.warnings.push(...out.warnings);
        return result;
      }

      const planned = planMeetings(docs).filter((p) => inWindow(p, window));
      if (!llm && planned.some((p) => !p.cancelled)) {
        result.warnings.push('llm_unavailable: no OPENROUTER_API_KEY or GEMINI_API_KEY is set; agenda items were not extracted');
      }
      for (const p of planned) {
        const d = p.doc;
        if (p.cancelled) {
          result.meetings.push(toMeeting(source.id, bodyId, p, cfg.default_time));
          continue;
        }
        let bytes: Uint8Array;
        let text: PdfText;
        try {
          bytes = await getBytes(d.url, http);
          text = await pdfText(bytes);
        } catch (e) {
          result.warnings.push(`${d.url}: fetch failed: ${(e as Error).message}`);
          continue;
        }
        const meeting = toMeeting(source.id, bodyId, p, findTime(text.text) ?? cfg.default_time);
        result.meetings.push(meeting);
        const hash = documentContentHash(bytes);
        if (prev?.documentHashes[d.url] === hash) continue; // D11: unchanged since last run
        result.documents.push({ url: d.url, fetched_at: stamp(), content_hash: hash, raw: text.text, kind: 'pdf_text' });
        if (!llm) continue;
        const out = await extractDocument({ source_id: source.id, body_id: bodyId, url: d.url, pdf: bytes, text, known: meeting, llm, models, now });
        result.documents.push(...out.documents);
        result.warnings.push(...out.warnings);
        result.items.push(...out.items.map((i) => ({ ...i, meeting_external_id: meeting.external_id })));
      }
      return result;
    },
  };
}

export const dudaCollectionAdapter: Adapter = createDudaCollectionAdapter();
