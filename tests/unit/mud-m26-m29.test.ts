import { describe, expect, it } from 'vitest';
import { DiscoveryConfigSchema, parseIndex, pickPerDate } from '@/lib/adapters/discover';
import { meetingFromLink } from '@/lib/adapters/llmExtract';
import { loadSources } from '@/lib/ingest/registry';

// MUD rollout buckets M26-M29: the cases their configs handle that M23-M25's don't.
// Markup is cut down from the district pages as seen Dec 22, 2026; link targets are shortened.
const sources = loadSources();
const docsOf = (id: string, html: string) => {
  const cfg = DiscoveryConfigSchema.parse(sources.find((s) => s.id === id)!.config);
  return pickPerDate(parseIndex(html, cfg.index_url, cfg).docs).docs;
};
const drive = (id: string, text: string) => `<a href="https://drive.google.com/file/d/${id}/view?usp=sharing">${text}</a>`;

describe('MUD buckets M26-M29', () => {
  it('Off Cinco: takes the English agenda when the line links languages, and sees "| Cancelled"', () => {
    const docs = docsOf(
      'hcmud_382',
      `<p>2026-12-02 – Regular: No meeting<br>2026-09-02 – Regular: ${drive('sep', 'Agenda')} | ${drive('m', 'Minutes')}<br>
       2026-08-05 – Regular: ${drive('aug', 'Agenda')} | Cancelled<br>
       2026-05-06 – Regular: Agenda (${drive('en', 'English')}, ${drive('es', 'Español')}) | ${drive('m2', 'Minutes')}</p>`,
    );
    expect(docs.map((d) => [d.date, d.url.split('/')[5], meetingFromLink('s', 'b', d).status])).toEqual([
      ['2026-05-06', 'en', 'scheduled'],
      ['2026-08-05', 'aug', 'cancelled'],
      ['2026-09-02', 'sep', 'scheduled'],
    ]);
  });

  it('Off Cinco, all buckets: a translated supplemental agenda never replaces the agenda, but counts when the line has no other', () => {
    const html = `<p>2026-05-13 – Special: ${drive('main', 'Agenda')} | Supplemental Agenda (${drive('sup', 'English')}, ${drive('es', 'Español')}) | ${drive('m', 'Minutes')}<br>
      2026-04-08 – Regular: Agenda and Supplemental Agenda (${drive('both', 'English')}, ${drive('es2', 'Español')})<br>
      2026-03-11 – Regular: Agenda (${drive('en', 'English')}, ${drive('es3', 'Español')})</p>`;
    for (const id of ['hcmud_400', 'hcmud_119', 'weston_mud', 'hcmud_167', 'hc_esd_60']) {
      expect(docsOf(id, html).map((d) => [d.date, d.type, d.url.split('/')[5]]), id).toEqual([
        ['2026-03-11', 'regular', 'en'],
        ['2026-04-08', 'regular', 'both'],
        ['2026-05-13', 'special', 'main'],
      ]);
    }
  });

  it('ESD 20: the supplemental, translated agenda does not replace the regular one; San Jacinto specials are typed special', () => {
    const link = (file: string, text: string) => `<a href="/up/${file}">${text}</a>`;
    const esd20 = link('09-10-2026-Regular-Agenda.pdf', '09-10-2026, Regular Agenda') + link('09-10-2026-Supplemental-Agendas-Eng-SpanVietChin.pdf', '09-10-2026, Supplemental Agendas Eng, Span,Viet,Chin');
    expect(docsOf('hc_esd_20', esd20).map((d) => d.filename)).toEqual(['09-10-2026-Regular-Agenda.pdf']);
    const sanjac = link('12-02-26-special-board-meeting-agenda.pdf', 'Agenda') + link('12-14-26-board-meeting-agenda.pdf', 'Agenda');
    expect(docsOf('san_jacinto_college_board', sanjac).map((d) => [d.date, d.type])).toEqual([['2026-12-02', 'special'], ['2026-12-14', 'regular']]);
  });

  it('NWHCMUD 24: Executive Committee meetings are not typed as the regular board meeting', () => {
    const docs = docsOf('nwhcmud_24', `<p>2026-12-08 – Regular: ${drive('b', 'Agenda')}<br>2026-12-07 – Executive: ${drive('x', 'Agenda')}</p>`);
    expect(docs.map((d) => [d.date, d.type])).toEqual([['2026-12-07', 'special'], ['2026-12-08', 'regular']]);
  });

  it('Infinity: a tax-rate hearing notice on the same date does not replace the agenda', () => {
    const html = `<h3>Meeting Agendas</h3><p>${drive('agenda', '2026-10-08 (PDF)')}</p><p>${drive('hearing', '2026-10-08- Public Hearing on Tax Rate (PDF)')}</p>
      <h3>Meeting Minutes</h3><p>${drive('minutes', '2026-10-08 (PDF)')}</p>`;
    for (const id of ['whcmud_6', 'hcfwsd_1a', 'hcwcid_84']) expect(docsOf(id, html).map((d) => d.url.split('/')[5])).toEqual(['agenda']);
  });

  it('MUD 500: uses the Internal agenda, not the Master District one posted beside it', () => {
    const up = 'https://www.hcmud500.org/wp-content/uploads/2026/12/';
    const docs = docsOf('hcmud_500', `<p><a href="${up}HC-500I-Dec-Agenda.pdf">12.08.2026 - Internal Agenda</a><br><a href="${up}HC500M-Dec-Agenda.pdf">12.08.2026 - Master Agenda</a></p>`);
    expect(docs.map((d) => [d.date, d.filename])).toEqual([['2026-12-08', 'HC-500I-Dec-Agenda.pdf']]);
  });

  it('MUD 500 Master District: a second source for the same body, agendas only', () => {
    const up = 'https://www.hcmud500.org/wp-content/uploads/2026/';
    const docs = docsOf('hcmud_500_master', `<ul><li><a href="${up}11/HC-500-Master-Agenda-11-10-26.pdf">11.10.2026</a></li></ul><ul><li><a href="${up}12/master-11.10.26-1689_001.pdf">11.10.2026</a></li></ul>`);
    expect(docs.map((d) => [d.date, d.filename])).toEqual([['2026-11-10', 'HC-500-Master-Agenda-11-10-26.pdf']]);
    expect(sources.find((s) => s.id === 'hcmud_500_master')?.body_id).toBe('hcmud_500');
  });

  it('MUD 468: agendas only, though minutes links show the same dates', () => {
    const up = 'https://hcmud468.com/wp-content/uploads/2026/';
    const docs = docsOf('hcmud_468', `<a href="${up}11/HC-468-Draft-Minutes-11-4-26.pdf">11/04/2026</a><a href="${up}10/HC-468-Agenda-11-4-26.pdf">11/04/2026</a>`);
    expect(docs.map((d) => [d.date, d.filename])).toEqual([['2026-11-04', 'HC-468-Agenda-11-4-26.pdf']]);
  });
});
