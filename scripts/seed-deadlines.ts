import { config } from 'dotenv'
import { db } from '../lib/db'
import { loadBodyCatalog } from '../lib/ingest/catalog'
import { deadlineKey, loadDeadlines } from '../lib/ingest/deadlines'

config({ path: '.env.local', quiet: true })

const rows = loadDeadlines()
const bodyIds = new Set(loadBodyCatalog().map((b) => b.id))
for (const row of rows) if (!bodyIds.has(row.body_id)) throw new Error(`deadline body ${row.body_id} is not in the catalog`)

async function main() {
  if (process.argv.includes('--check')) {
    console.log(`Validated ${rows.length} deadline(s).`)
    return
  }
  if (!process.argv.includes('--apply')) throw new Error('Dry run only. Use --apply to write the validated deadlines to Supabase.')
  // The table has no unique key, so match this year's row by hand: update it if it's there, else add it.
  const existing = await db().from('deadlines').select('id, body_id, type, date').in('body_id', rows.map((r) => r.body_id))
  if (existing.error) throw new Error('Reading deadlines failed.')
  for (const row of rows) {
    const old = existing.data.find((d) => deadlineKey(d) === deadlineKey(row))
    const { error } = old ? await db().from('deadlines').update(row).eq('id', old.id) : await db().from('deadlines').insert(row)
    if (error) throw new Error(`Saving the ${row.type} deadline for ${row.body_id} failed.`)
  }
  console.log(`Saved ${rows.length} deadline(s).`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Deadline seed failed.')
  process.exitCode = 1
})
