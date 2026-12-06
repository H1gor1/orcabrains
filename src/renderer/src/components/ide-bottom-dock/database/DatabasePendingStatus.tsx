import { useEffect, useState, type ReactNode } from 'react'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'

export function DatabasePendingStatus({ children }: { children: ReactNode }): React.JSX.Element {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 200)
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      {visible && (
        <>
          <LoadingSpinner className="size-3.5" />
          {children}
        </>
      )}
    </span>
  )
}
