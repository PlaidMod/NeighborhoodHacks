import { readFileSync } from 'node:fs';
import { DateTime } from 'luxon';
import { parse } from 'yaml';
import { z } from 'zod';

// data/deadlines.yaml: the hand-entered rows of the `deadlines` table. The alerts job reads the
// `protest` row for the HCAD reminder (lib/sms/job.ts).

export const DeadlineSchema = z.object({
  body_id: z.string().regex(/^[a-z0-9_]+$/),
  type: z.enum(['protest']),
  date: z.string().refine((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && DateTime.fromISO(d).isValid, 'date must be a real yyyy-MM-dd day'),
  source_url: z.string().url(),
});
export type DeadlineRow = z.infer<typeof DeadlineSchema>;

/** One deadline per body, type and year, so loading the file twice can't leave two. */
export const deadlineKey = (d: { body_id: string | null; type: string | null; date: string | null }) => `${d.body_id}|${d.type}|${d.date?.slice(0, 4)}`;

export function parseDeadlines(yamlText: string): DeadlineRow[] {
  const rows = z.array(DeadlineSchema).parse(parse(yamlText) ?? []);
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(deadlineKey(row))) throw new Error(`two ${row.type} deadlines for ${row.body_id} in ${row.date.slice(0, 4)}`);
    seen.add(deadlineKey(row));
  }
  return rows;
}

export const loadDeadlines = (path = 'data/deadlines.yaml') => parseDeadlines(readFileSync(path, 'utf8'));
