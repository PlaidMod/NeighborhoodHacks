"use client"

import { ArrowRight, Loader2, MapPin } from "lucide-react"
import { useTranslations } from "next-intl"
import * as React from "react"
import { Button } from "@/components/ui/button"
import { validateAddress } from "@/lib/address"
import type { LookupErrorCode } from "@/lib/contracts/lookup"
import { DEMO_ADDRESSES } from "@/lib/prototype/zips"
import { readBrowserProfile, rememberBrowserAddress } from "@/lib/prototype/profile-storage"
import { cn } from "@/lib/utils"

// /start's address step. It only checks that something address-like was typed; the caller sends
// it to /api/lookup (any Harris County address works) and passes back the lookup's error, if any.
// The address stays in this browser's profile and the lookup's POST body, never in a URL.

export function AddressForm({
  initial = "",
  onSubmit,
  pending = false,
  lookupError = null,
  size = "lg",
}: {
  initial?: string
  /** Called with the cleaned-up address. */
  onSubmit: (address: string) => void
  /** A lookup is running: the button waits and the status is announced. */
  pending?: boolean
  /** The last lookup's error code (Lookup.errors), shown under the box. */
  lookupError?: LookupErrorCode | null
  size?: "lg" | "md"
}) {
  const tHome = useTranslations("Home")
  const tLookup = useTranslations("Lookup")
  const tResults = useTranslations("Results")
  const [value, setValue] = React.useState(initial)
  const [error, setError] = React.useState<"empty" | "too_long" | null>(null)
  const [focused, setFocused] = React.useState(false)
  const messageId = React.useId()

  React.useEffect(() => {
    if (initial) return
    const saved = readBrowserProfile()
    // Hydrate from the browser-only profile after the first client render (not the demo profile).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (saved && !saved.demo && saved.address) setValue(saved.address)
  }, [initial])

  function submit(addr: string) {
    if (pending) return
    const check = validateAddress(addr)
    if (!check.ok) return setError(check.reason)
    setError(null)
    rememberBrowserAddress(check.value)
    onSubmit(check.value)
  }

  const message = error ? tHome(`errors.${error}`) : lookupError && !pending ? tLookup(`errors.${lookupError}`) : null

  return (
    <div className="relative">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit(value)
        }}
        noValidate
        aria-busy={pending}
        className={cn(
          "flex items-center gap-2 rounded-full bg-white p-1.5 pl-5 shadow-[0_1px_0_rgb(27_38_59/0.04),0_12px_32px_-12px_rgb(27_38_59/0.18)] ring-1 ring-border transition-shadow focus-within:ring-2 focus-within:ring-denim",
          message && "ring-2 ring-brick",
        )}
      >
        <MapPin aria-hidden className="size-5 shrink-0 text-brick" />
        <input
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            if (error) setError(null)
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          placeholder="1500 Heights Blvd, Houston, TX 77008"
          aria-label={tHome("addressLabel")}
          aria-invalid={!!message}
          aria-describedby={message ? messageId : undefined}
          autoComplete="off"
          className={cn(
            "min-w-0 flex-1 bg-transparent font-medium outline-none placeholder:text-muted-foreground/70",
            size === "lg" ? "h-12 text-base" : "h-10 text-sm",
          )}
        />
        <Button type="submit" size={size === "lg" ? "lg" : "default"} className="shrink-0" disabled={pending}>
          <span className="hidden sm:inline">Find my governments</span>
          <span className="sm:hidden">Go</span>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : <ArrowRight data-icon="inline-end" />}
        </Button>
      </form>
      <p role="status" aria-live="polite" className={cn("mt-2 pl-5 text-sm text-muted-foreground", !pending && "sr-only")}>
        {pending ? tResults("finding") : ""}
      </p>
      {message && (
        <p id={messageId} role="alert" className="mt-2 pl-5 text-sm font-medium text-brick">
          {message}
        </p>
      )}
      {focused && !value && !pending && (
        <div className="absolute inset-x-0 top-full z-20 mt-2 overflow-hidden rounded-3xl bg-white p-2 shadow-xl ring-1 ring-border">
          <p className="px-3 pt-2 pb-1 text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
            Try a demo address
          </p>
          {DEMO_ADDRESSES.map((d) => (
            <button
              key={d.label}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setValue(d.label)
                submit(d.label)
              }}
              className="flex w-full items-center justify-between gap-3 rounded-2xl px-3 py-2.5 text-left text-sm hover:bg-muted"
            >
              <span className="flex items-center gap-2.5 font-medium">
                <MapPin aria-hidden className="size-4 text-muted-foreground" />
                {d.label}
              </span>
              <span className="hidden text-xs text-muted-foreground sm:block">{d.hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
