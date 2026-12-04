import { useLayoutEffect } from 'react'
import type { editor } from 'monaco-editor'
import { isLogScrollAtEnd } from '@/hooks/use-log-scroll-follow'

export function useMonacoLogScrollFollow(
  codeEditor: editor.IStandaloneCodeEditor | null,
  enabled: boolean
): void {
  useLayoutEffect(() => {
    if (!codeEditor || !enabled) {
      return
    }
    let following = true
    const follow = (): void => {
      if (following && codeEditor.getLayoutInfo().height > 0) {
        codeEditor.setScrollTop(codeEditor.getScrollHeight())
      }
    }
    const scroll = codeEditor.onDidScrollChange((event) => {
      if (
        event.scrollTopChanged &&
        !event.scrollHeightChanged &&
        codeEditor.getLayoutInfo().height > 0
      ) {
        following = isLogScrollAtEnd(
          event.scrollTop,
          codeEditor.getLayoutInfo().height,
          event.scrollHeight
        )
      }
    })
    const contentSize = codeEditor.onDidContentSizeChange(follow)
    const layout = codeEditor.onDidLayoutChange(follow)
    follow()
    return () => {
      scroll.dispose()
      contentSize.dispose()
      layout.dispose()
    }
  }, [codeEditor, enabled])
}
