import type { ReactNode } from 'react'
import { Loader2 } from 'lucide-react'

/** Loading and failed states for one dashboard section. A failed source says
 *  so; it never falls through to an empty list or a zero. */
export function SectionState({
  isPending,
  isError,
  children,
}: {
  isPending: boolean
  isError: boolean
  children: ReactNode
}) {
  if (isPending)
    return (
      <div className="flex justify-center py-6" role="status">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        <span className="sr-only">Loading</span>
      </div>
    )
  if (isError)
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        Unavailable. Retrying automatically.
      </p>
    )
  return children
}
