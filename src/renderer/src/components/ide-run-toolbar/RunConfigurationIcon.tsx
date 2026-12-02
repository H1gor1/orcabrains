import { Coffee, Container, FileCode2, FileText, Sprout, Terminal } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { RunConfigurationKind } from '@/components/right-sidebar/services/run-configuration-storage'

export function RunConfigurationIcon({
  kind,
  className
}: {
  kind: RunConfigurationKind | 'current-file'
  className?: string
}): React.JSX.Element {
  switch (kind) {
    case 'spring-boot':
      return <Sprout className={cn('size-3.5 shrink-0 text-status-success', className)} />
    case 'java':
      return <Coffee className={cn('size-3.5 shrink-0 text-status-warning-text', className)} />
    case 'docker-compose':
      return <Container className={cn('size-3.5 shrink-0 text-callout-note', className)} />
    case 'node':
      return <FileCode2 className={cn('size-3.5 shrink-0 text-status-success', className)} />
    case 'current-file':
      return <FileText className={cn('size-3.5 shrink-0 text-muted-foreground', className)} />
    case 'shell':
      return <Terminal className={cn('size-3.5 shrink-0 text-muted-foreground', className)} />
  }
}

export function getRunConfigurationKindLabel(kind: RunConfigurationKind): string {
  switch (kind) {
    case 'docker-compose':
      return 'Docker Compose'
    case 'spring-boot':
      return 'Spring Boot'
    case 'java':
      return 'Java'
    case 'node':
      return 'Node.js'
    case 'shell':
      return 'Shell'
  }
}
