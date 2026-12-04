import { Fragment, useId, useRef, useState, type ReactNode } from 'react'
import { clampSidebarResizeWidth } from '@/hooks/useSidebarResize'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'

type DockPane = { label: string; content: ReactNode }

const MIN_SHARE = 10
const KEYBOARD_STEP = 3

export function DockPaneSplit({
  id,
  initialSizes,
  panes
}: {
  id: 'debug' | 'services'
  initialSizes: number[]
  panes: DockPane[]
}): React.JSX.Element {
  const t = useTranslate()
  const paneId = useId()
  const narrow = useMediaQuery('(width < 48rem)')
  const stacked = id === 'debug' && narrow
  const storageKey = `orca.ide.bottom-dock.${id}.sizes`
  const [sizes, setSizes] = useState(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
      if (
        Array.isArray(stored) &&
        stored.length === initialSizes.length &&
        stored.every((size): size is number => typeof size === 'number' && size >= MIN_SHARE) &&
        Math.abs(stored.reduce((sum, size) => sum + size, 0) - 100) < 0.01
      ) {
        return stored
      }
    } catch {
      // Use the default layout when storage is unavailable.
    }
    return initialSizes
  })
  const drag = useRef<{
    pointerId: number
    start: number
    extent: number
    sizes: number[]
    pendingSizes: number[]
  } | null>(null)

  function resize(index: number, start: number[], delta: number): number[] {
    const pairSize = start[index] + start[index + 1]
    const left = clampSidebarResizeWidth(start[index] + delta, MIN_SHARE, pairSize - MIN_SHARE)
    const next = [...start]
    next[index] = left
    next[index + 1] = pairSize - left
    setSizes(next)
    return next
  }

  function persist(next: number[]): void {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      // The layout still works when storage is unavailable.
    }
  }

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-1 overflow-hidden', stacked && 'flex-col')}>
      {panes.map(({ label, content }, index) => (
        <Fragment key={label}>
          <div
            className="flex min-h-0 min-w-0 basis-0 flex-col overflow-hidden"
            id={`${paneId}-${index}`}
            style={{ flexGrow: sizes[index] }}
          >
            {content}
          </div>
          {index < panes.length - 1 && (
            <div
              role="separator"
              tabIndex={0}
              aria-orientation={stacked ? 'horizontal' : 'vertical'}
              aria-controls={`${paneId}-${index}`}
              aria-label={t('ide.bottomDock.resizePane', 'Resize {{pane}}', { pane: label })}
              aria-valuenow={Math.round(sizes[index])}
              aria-valuemin={MIN_SHARE}
              aria-valuemax={Math.round(sizes[index] + sizes[index + 1] - MIN_SHARE)}
              className={cn(
                'relative shrink-0 touch-none select-none bg-border/25 before:absolute before:bg-border hover:bg-ring/35 focus-visible:bg-ring/35 focus-visible:outline-none active:bg-ring/50',
                stacked
                  ? 'h-1 cursor-row-resize before:inset-x-0 before:top-1/2 before:h-px'
                  : 'w-1 cursor-col-resize before:inset-y-0 before:left-1/2 before:w-px'
              )}
              onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary) {
                  return
                }
                const handle = event.currentTarget
                const parent = handle.parentElement
                if (!parent) {
                  return
                }
                const extent = stacked
                  ? parent.clientHeight - (panes.length - 1) * handle.offsetHeight
                  : parent.clientWidth - (panes.length - 1) * handle.offsetWidth
                if (extent > 0) {
                  handle.setPointerCapture(event.pointerId)
                  drag.current = {
                    pointerId: event.pointerId,
                    start: stacked ? event.clientY : event.clientX,
                    extent,
                    sizes,
                    pendingSizes: sizes
                  }
                }
              }}
              onPointerMove={(event) => {
                const start = drag.current
                if (start?.pointerId === event.pointerId) {
                  const position = stacked ? event.clientY : event.clientX
                  start.pendingSizes = resize(
                    index,
                    start.sizes,
                    ((position - start.start) / start.extent) * 100
                  )
                }
              }}
              onLostPointerCapture={(event) => {
                if (drag.current?.pointerId === event.pointerId) {
                  persist(drag.current.pendingSizes)
                  drag.current = null
                }
              }}
              onKeyDown={(event) => {
                const deltas: Record<string, number> = {
                  [stacked ? 'ArrowUp' : 'ArrowLeft']: -KEYBOARD_STEP,
                  [stacked ? 'ArrowDown' : 'ArrowRight']: KEYBOARD_STEP,
                  Home: -100,
                  End: 100
                }
                const delta = deltas[event.key]
                if (delta !== undefined) {
                  event.preventDefault()
                  persist(resize(index, sizes, delta))
                }
              }}
            />
          )}
        </Fragment>
      ))}
    </div>
  )
}
