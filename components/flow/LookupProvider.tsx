'use client'

import { createContext, useCallback, useContext, useMemo, useReducer, useRef } from 'react'
import { INITIAL_LOOKUP_STATE, lookupReducer, type LookupState } from '@/lib/flow/lookupState'
import { requestLookup } from '@/lib/flow/requestLookup'

// Keeps the address lookup running while the visitor moves from home to the stake picker
// to results. The submitted address is also retained in the browser profile only; never in
// a server cookie, account, link or request log.

type LookupContextValue = {
  state: LookupState
  start: (address: string) => void
  reset: () => void
}

const LookupContext = createContext<LookupContextValue | null>(null)

export function LookupProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(lookupReducer, INITIAL_LOOKUP_STATE)
  const lastId = useRef(0)

  const start = useCallback((address: string) => {
    const requestId = ++lastId.current
    dispatch({ type: 'start', requestId })
    void requestLookup(address).then((result) =>
      dispatch(result.ok ? { type: 'success', requestId, data: result.data } : { type: 'failure', requestId, code: result.code }),
    )
  }, [])

  const reset = useCallback(() => {
    lastId.current++
    dispatch({ type: 'reset' })
  }, [])

  const value = useMemo(() => ({ state, start, reset }), [state, start, reset])
  return <LookupContext.Provider value={value}>{children}</LookupContext.Provider>
}

export function useLookup(): LookupContextValue {
  const value = useContext(LookupContext)
  if (!value) throw new Error('useLookup must be used inside LookupProvider')
  return value
}
