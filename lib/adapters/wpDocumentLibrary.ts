import { load } from 'cheerio';
import { z } from 'zod';
import type { Adapter, AdapterResult, Meeting, SourceConfig } from './types';
import { getBytes, getJson, PDF_TIMEOUT_MS, type HttpOptions } from './http';
import { inWindow, parseDocDate, toRegExp } from './discover';
import { geminiFromEnv, modelsFromEnv, type GeminiModels, type LlmClient } from './gemini';
import { extractDocument } from './llmExtract';
import { getPdfText, type PdfText } from './pdfText';
import { runMinutesResults } from './minutes';
import { documentContentHash, sha1 } from '@/lib/ingest/hash';
import { parseClock, toChicagoIso } from '@/lib/ingest/normalize';

// WordPress "Document Library Pro" adapter. Used by port_houston_commission (porthouston.com).
// The agendas page lists its PDFs with JavaScript, so they aren't in the page HTML that
// llm_extract reads. The same documents come from the public WordPress REST API
// (inspected 2026-11-10):
//   /wp-json/wp/v2/dlp_document?doc_categories=<ids>&per_page=100&orderby=date&order=desc
//   -> [{ id, date, title: { rendered: "November 10, 2026 – Port Commission Budget Meeting (Hybrid)" },
//         download_url, doc_categories: [316] }]
// Each meeting has several documents: the posted notice/agenda, a "Public Book" (agenda plus all
// backup, often 100+ pages), and sometimes memos or plans. The notice is the agenda we read.
// A notice whose title says CANCELLED marks the meeting cancelled.

export const WpDocumentLibraryConfigSchema = z
  .object({
    site: z.string().url(),
    /** doc_categories IDs that hold agendas. */
    agenda_categories: z.array(z.number().int()).min(1),
    /** doc_categories ID that holds minutes (results mode). */
    minutes_category: z.number().int().optional(),
    /** Titles matching this are special meetings. */
    special_pattern: z.string().default('(?i)special'),
    /** Titles matching this are not the agenda (backup books, memos, plans). */
    skip_pattern: z.string().default('(?i)public book|memo|impact statement|plan|presentation|audio'),
    cancelled_pattern: z.string().default('(?i)cancel+ed'),
    default_time: z.string().optional(),
  })
  .loose();
export type WpDocumentLibraryConfig = z.infer<typeof WpDocumentLibraryConfigSchema>;

export type WpDocument = { id: number; date?: string; title?: { rendered?: string }; download_url?: string; doc_categories?: number[] };

export type ListedDoc = { id: number; title: string; url: string; date: string; type: 'regular' | 'special' };

export type PlannedMeeting = {
  date: string;
  type: 'regular' | 'special';
  cancelled: boolean;
  /** The notice/agenda to read; undefined when none is posted (only backup documents). */
  agenda?: ListedDoc;
  docs: ListedDoc[];
};

/** Rendered WordPress titles carry HTML entities (&#8211;). */
export const decodeTitle = (html: string) => load(`<p>${html}</p>`)('p').text().replace(/\s+/g, ' ').trim();

export const listUrl = (site: string, categories: number[]) =>
  `${site.replace(/\/$/, '')}/wp-json/wp/v2/dlp_document?doc_categories=${categories.join(',')}&per_page=100&orderby=date&order=desc&_fields=id,date,title,download_url,doc_categories`;

/** Dated documents from the API (date and type from the title; the post date is only the upload date). */
export function parseDocs(raw: WpDocument[], cfg: Pick<WpDocumentLibraryConfig, 'special_pattern'>): { docs: ListedDoc[]; undated: string[] } {
  const special = toRegExp(cfg.special_pattern);
  const docs: ListedDoc[] = [];
  const undated: string[] = [];
  for (const d of raw) {
    const title = decodeTitle(d.title?.rendered ?? '');
    const url = d.download_url?.trim();
    if (!url) continue;
    const parsed = parseDocDate(title);
    if (!parsed || !parsed.day_known) {
      undated.push(title || url);
      continue;
    }
    docs.push({ id: d.id, title, url, date: parsed.date, type: special.test(title) ? 'special' : 'regular' });
  }
  return { docs, undated };
}

/** One entry per meeting (date + type), with the agenda notice picked out. */
export function planMeetings(docs: ListedDoc[], cfg: Pick<WpDocumentLibraryConfig, 'skip_pattern' | 'cancelled_pattern'>): PlannedMeeting[] {
  const skip = toRegExp(cfg.skip_pattern);
  const cancelled = toRegExp(cfg.cancelled_pattern);
  const groups = new Map<string, ListedDoc[]>();
  for (const d of docs) {
    const key = `${d.date}|${d.type}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  return [...groups.values()]
    .map((g) => {
      const isCancelled = g.some((d) => cancelled.test(d.title));
      // Newest upload first (API order), so a re-posted amended notice wins.
      const agenda = isCancelled ? undefined : g.find((d) => !skip.test(d.title));
      return { date: g[0]!.date, type: g[0]!.type, cancelled: isCancelled, agenda, docs: g };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));
}

/** The meeting time from the notice text ("at 9:00 a.m."), or undefined. */
export function findTime(text: string): string | undefined {
  const m = text.match(/\b(\d{1,2}:\d{2})\s*([ap])\.?\s*m\b\.?/i);
  if (!m) return undefined;
  const t = `${m[1]} ${m[2]!.toLowerCase()}m`;
  return parseClock(t) ? t : undefined;
}

export const meetingId = (sourceId: string, date: string, type: string) => sha1(`${sourceId}:${date}:${type}`);

export function toMeeting(sourceId: string, bodyId: string, p: PlannedMeeting, indexUrl: string, time?: string): Meeting {
  return {
    external_id: meetingId(sourceId, p.date, p.type),
    body_id: bodyId,
    date: toChicagoIso(p.date, time),
    type: p.type,
    status: p.cancelled ? 'cancelled' : 'scheduled',
    agenda_url: p.agenda?.url ?? p.docs.find((d) => toRegExp('(?i)cancel+ed').test(d.title))?.url ?? indexUrl,
  };
}

export type WpDocumentLibraryDeps = {
  http?: HttpOptions;
  now?: () => Date;
  /** null = no key (items are skipped with a warning). Default: geminiFromEnv() at run time. */
  llm?: LlmClient | null;
  models?: GeminiModels;
  pdfText?: (bytes: Uint8Array) => Promise<PdfText>;
};

export function createWpDocumentLibraryAdapter(deps: WpDocumentLibraryDeps = {}): Adapter {
  return {
    async run(source: SourceConfig, mode, window, prev): Promise<AdapterResult> {
      const result: AdapterResult = { meetings: [], items: [], documents: [], result_updates: [], warnings: [] };
      const cfg = WpDocumentLibraryConfigSchema.parse(source.config);
      const bodyId = source.body_id ?? source.id;
      const now = (deps.now ?? (() => new Date()))();
      const llm = deps.llm === undefined ? geminiFromEnv() : deps.llm;
      const models = deps.models ?? modelsFromEnv();
      const pdfText = deps.pdfText ?? getPdfText;
      const http = { timeoutMs: PDF_TIMEOUT_MS, ...deps.http };
      const stamp = () => new Date().toISOString();

      const fetchList = async (categories: number[]) => {
        const url = listUrl(cfg.site, categories);
        const raw = await getJson<WpDocument[]>(url, deps.http);
        result.documents.push({ url, fetched_at: stamp(), content_hash: documentContentHash(JSON.stringify(raw)), raw: JSON.stringify(raw), kind: 'json' });
        return parseDocs(raw, cfg).docs;
      };

      if (mode.kind === 'results') {
        // Step 10 (D22): outcomes from posted minutes, matched to known meetings by date and type.
        const known = mode.known ?? { meetings: [], items: [] };
        const meetings = mode.meeting_external_ids.flatMap((id) => {
          const m = known.meetings.find((x) => x.external_id === id);
          if (!m) result.warnings.push(`meeting ${id}: not in the known meetings; skipped`);
          return m ? [m] : [];
        });
        if (cfg.minutes_category === undefined) {
          result.warnings.push(`${source.id}: no minutes_category configured; results not checked`);
          return result;
        }
        const minutes = await fetchList([cfg.minutes_category]);
        const withUrls = meetings.map((m) => {
          if (m.minutes_url) return m;
          const hit = minutes.find((d) => meetingId(source.id, d.date, d.type) === m.external_id);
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

      const indexUrl = typeof source.config.index_url === 'string' ? source.config.index_url : cfg.site;
      const planned = planMeetings(await fetchList(cfg.agenda_categories), cfg).filter((p) => inWindow(p, window));
      if (!llm && planned.some((p) => p.agenda)) {
        result.warnings.push('llm_unavailable: no OPENROUTER_API_KEY or GEMINI_API_KEY is set; agenda items were not extracted');
      }

      for (const p of planned) {
        if (p.cancelled) {
          result.meetings.push(toMeeting(source.id, bodyId, p, indexUrl, cfg.default_time));
          continue;
        }
        if (!p.agenda) {
          result.warnings.push(`${p.date} ${p.type}: no agenda notice among ${p.docs.length} document(s); meeting not added`);
          continue;
        }
        let bytes: Uint8Array;
        let text: PdfText;
        try {
          bytes = await getBytes(p.agenda.url, http);
          text = await pdfText(bytes);
        } catch (e) {
          result.warnings.push(`${p.agenda.url}: fetch failed: ${(e as Error).message}`);
          continue;
        }
        const meeting = toMeeting(source.id, bodyId, p, indexUrl, findTime(text.text) ?? cfg.default_time);
        result.meetings.push(meeting);
        const hash = documentContentHash(bytes);
        if (prev?.documentHashes[p.agenda.url] === hash) continue; // D11: unchanged since last run
        result.documents.push({ url: p.agenda.url, fetched_at: stamp(), content_hash: hash, raw: text.text, kind: 'pdf_text' });
        if (!llm) continue;
        const out = await extractDocument({
          source_id: source.id,
          body_id: bodyId,
          url: p.agenda.url,
          pdf: bytes,
          text,
          known: meeting,
          llm,
          models,
          now,
        });
        result.documents.push(...out.documents);
        result.warnings.push(...out.warnings);
        result.items.push(...out.items.map((i) => ({ ...i, meeting_external_id: meeting.external_id })));
      }
      return result;
    },
  };
}

export const wpDocumentLibraryAdapter: Adapter = createWpDocumentLibraryAdapter();
