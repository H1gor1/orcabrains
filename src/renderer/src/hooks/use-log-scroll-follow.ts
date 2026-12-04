import { useCallback, useLayoutEffect, useRef } from 'react'

export function isLogScrollAtEnd(
  scrollTop: number,
  viewportHeight: number,
  scrollHeight: number
): boolean {
  return scrollHeight - viewportHeight - scrollTop < 8
}

export function useLogScrollFollow<T extends HTMLElement>(): (
  element: T | null
) => void | (() => void) {
  const viewport = useRef<T | null>(null)
  const following = useRef(true)
  const lastFollowedTop = useRef(0)

  const follow = useCallback(() => {
    const element = viewport.current
    if (!element?.clientHeight || !following.current) {
      return
    }
    const { scrollTop, clientHeight, scrollHeight } = element
    // A scroll can reach the DOM before its event, while a new log batch is committing.
    if (
      scrollTop < lastFollowedTop.current - 1 &&
      !isLogScrollAtEnd(scrollTop, clientHeight, scrollHeight)
    ) {
      following.current = false
      return
    }
    element.scrollTop = scrollHeight
    lastFollowedTop.current = element.scrollTop
  }, [])

  useLayoutEffect(follow)

  return useCallback(
    (element: T | null) => {
      if (!element) {
        return
      }
      viewport.current = element
      following.current = true
      lastFollowedTop.current = 0
      const onScroll = (): void => {
        if (element.clientHeight > 0) {
          following.current = isLogScrollAtEnd(
            element.scrollTop,
            element.clientHeight,
            element.scrollHeight
          )
          if (following.current) {
            lastFollowedTop.current = element.scrollTop
          }
        }
      }
      element.addEventListener('scroll', onScroll, { passive: true })
      const observer = new ResizeObserver(follow)
      observer.observe(element)
      follow()
      return () => {
        observer.disconnect()
        element.removeEventListener('scroll', onScroll)
        viewport.current = null
      }
    },
    [follow]
  )
}
