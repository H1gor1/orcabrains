import { describe, expect, it } from 'vitest'
import { JavaAnalyzerScheduler } from './java-analyzer-scheduler'

describe('JavaAnalyzerScheduler', () => {
  it('runs definitions ahead of queued outline and drops queued hover', async () => {
    const scheduler = new JavaAnalyzerScheduler()
    const order: string[] = []
    const blocker = Promise.withResolvers<void>()

    const firstDef = scheduler.enqueue(
      'definition',
      async () => {
        order.push('def-1:start')
        await blocker.promise
        order.push('def-1:end')
        return 'def-1'
      },
      null
    )

    // Hover arriving while a definition is active is dropped immediately.
    const droppedHover = scheduler.enqueue(
      'hover',
      async () => {
        order.push('hover:should-not-run')
        return 'hover'
      },
      null,
      'hover-1'
    )

    const emptySymbols: string[] = []
    const outline = scheduler.enqueue(
      'outline',
      async () => {
        order.push('outline')
        return ['sym']
      },
      emptySymbols
    )

    const secondDef = scheduler.enqueue(
      'definition',
      async () => {
        order.push('def-2')
        return 'def-2'
      },
      null
    )

    expect(await droppedHover).toBeNull()
    blocker.resolve()

    expect(await Promise.all([firstDef, secondDef, outline])).toEqual(['def-1', 'def-2', ['sym']])
    expect(order).toEqual(['def-1:start', 'def-1:end', 'def-2', 'outline'])
  })

  it('aborts an in-flight hover immediately when a definition arrives', async () => {
    const scheduler = new JavaAnalyzerScheduler()
    let hoverAborted = false
    const hoverStarted = Promise.withResolvers<void>()
    const hoverGate = Promise.withResolvers<void>()

    const hoverPromise = scheduler.enqueue(
      'hover',
      async (signal) => {
        signal.addEventListener('abort', () => {
          hoverAborted = true
          hoverGate.resolve()
        })
        hoverStarted.resolve()
        await hoverGate.promise
        return signal.aborted ? null : 'hover-result'
      },
      null,
      'hover-in-flight'
    )

    await hoverStarted.promise

    const defPromise = scheduler.enqueue('definition', async () => 'def-result', null)

    expect(hoverAborted).toBe(true)
    expect(await hoverPromise).toBeNull()
    expect(await defPromise).toBe('def-result')
  })

  it('lets a definition preempt a running outline, which still delivers its result', async () => {
    const scheduler = new JavaAnalyzerScheduler()
    const order: string[] = []
    const outline = scheduler.enqueue<string[]>(
      'outline',
      async (signal) => {
        order.push('outline')
        if (order.length > 1) {
          return ['sym']
        }
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true })
        )
        return []
      },
      []
    )
    const definition = scheduler.enqueue(
      'definition',
      async () => {
        order.push('definition')
        return 'def'
      },
      null
    )

    expect(await definition).toBe('def')
    expect(await outline).toEqual(['sym'])
    expect(order).toEqual(['outline', 'definition', 'outline'])
  })

  it('enforces single-flight hover and explicit cancellation by requestId', async () => {
    const scheduler = new JavaAnalyzerScheduler()
    const started = Promise.withResolvers<void>()
    const abortedIds: string[] = []

    const hover1 = scheduler.enqueue(
      'hover',
      async (signal) => {
        const done = Promise.withResolvers<void>()
        signal.addEventListener('abort', () => {
          abortedIds.push('h1')
          done.resolve()
        })
        started.resolve()
        await done.promise
        return null
      },
      null,
      'h1'
    )
    await started.promise

    const hover2 = scheduler.enqueue('hover', async () => 'h2-result', null, 'h2')
    const hover3 = scheduler.enqueue('hover', async () => 'h3-result', null, 'h3')

    // h1 was aborted by h2, h2 was superseded in queue by h3.
    expect(abortedIds).toEqual(['h1'])
    expect(await hover1).toBeNull()
    expect(await hover2).toBeNull()
    expect(await hover3).toBe('h3-result')

    // Explicit cancelHover only cancels matching requestId.
    const h4Started = Promise.withResolvers<void>()
    let h4Aborted = false
    const h4 = scheduler.enqueue(
      'hover',
      async (signal) => {
        const done = Promise.withResolvers<void>()
        signal.addEventListener('abort', () => {
          h4Aborted = true
          done.resolve()
        })
        h4Started.resolve()
        await done.promise
        return signal.aborted ? null : 'h4-result'
      },
      null,
      'h4'
    )
    await h4Started.promise

    scheduler.cancelHover('other-id')
    expect(h4Aborted).toBe(false)
    scheduler.cancelHover('h4')
    expect(h4Aborted).toBe(true)
    expect(await h4).toBeNull()
  })

  it('never lets a failing hover or outline block subsequent definitions', async () => {
    const scheduler = new JavaAnalyzerScheduler()
    const failedHover = scheduler.enqueue(
      'hover',
      async () => {
        throw new Error('hover failed')
      },
      null,
      'h-err'
    )
    const emptyOutline: string[] = []
    const failedOutline = scheduler.enqueue(
      'outline',
      async () => {
        throw new Error('outline failed')
      },
      emptyOutline
    )
    const def = scheduler.enqueue('definition', async () => 'ok', null)

    expect(await failedHover).toBeNull()
    expect(await failedOutline).toEqual([])
    expect(await def).toBe('ok')
  })
})
