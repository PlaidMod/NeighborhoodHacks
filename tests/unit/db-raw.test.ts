import { describe, expect, it } from 'vitest'
import { DatabaseQueryError, rows } from '@/lib/db/raw'

describe('rows()', () => {
  it('keeps the error code and nothing else from a failed query', async () => {
    const failed = rows(Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'no match for 123 MAIN ST', details: '123 MAIN ST' } }))
    const error = await failed.catch((e: unknown) => e)
    expect(error).toBeInstanceOf(DatabaseQueryError)
    expect(error).toMatchObject({ code: 'PGRST202', message: 'Database query failed' })
    expect(JSON.stringify(error) + String(error)).not.toContain('MAIN')
    await expect(rows(Promise.resolve({ data: null, error: { message: 'fetch failed' } }))).rejects.toMatchObject({ code: null })
  })
})
