import type { LookupErrorCode, LookupRequest, LookupResponse } from '@/lib/contracts/lookup'

// One call to /api/lookup from the browser, shared by the /address flow (LookupProvider) and
// /start's onboarding. The address goes in the POST body only: never in a URL, cookie or log.

export type LookupResult = { ok: true; data: LookupResponse } | { ok: false; code: LookupErrorCode }

const CODES: readonly LookupErrorCode[] = ['invalid_address', 'not_found', 'outside_harris', 'rate_limited', 'server_error']

function codeFromStatus(status: number): LookupErrorCode {
  if (status === 400) return 'invalid_address'
  if (status === 404) return 'not_found'
  if (status === 422) return 'outside_harris'
  if (status === 429) return 'rate_limited'
  return 'server_error'
}

function isLookupResponse(body: unknown): body is LookupResponse {
  return typeof body === 'object' && body !== null && typeof (body as LookupResponse).bodies_token === 'string'
}

export async function requestLookup(address: string): Promise<LookupResult> {
  const request: LookupRequest = { address }
  try {
    const res = await fetch('/api/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
    const body: unknown = await res.json().catch(() => null)
    if (res.ok && isLookupResponse(body)) return { ok: true, data: body }
    const code = (body as { error?: { code?: unknown } } | null)?.error?.code
    return { ok: false, code: CODES.includes(code as LookupErrorCode) ? (code as LookupErrorCode) : codeFromStatus(res.status) }
  } catch {
    return { ok: false, code: 'server_error' }
  }
}
