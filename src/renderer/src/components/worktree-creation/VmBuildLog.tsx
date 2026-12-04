import { useLogScrollFollow } from '@/hooks/use-log-scroll-follow'

// Recipe stderr explains both slow progress and failures; retain the same fixed log surface.
export function VmBuildLog({
  log,
  emptyLabel
}: {
  log: string
  emptyLabel: string
}): React.JSX.Element {
  const logViewport = useLogScrollFollow<HTMLPreElement>()
  return (
    <pre
      ref={logViewport}
      tabIndex={0}
      className="scrollbar-sleek h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 font-mono text-[11px] leading-4 text-muted-foreground"
    >
      {log || <span className="text-muted-foreground/60">{emptyLabel}</span>}
    </pre>
  )
}
