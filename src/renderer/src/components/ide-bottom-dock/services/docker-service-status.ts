import type {
  DockerContainerInfo,
  DockerContainerState
} from '../../../../../shared/docker-services/docker-services-contract'

export type DockerTreeState =
  | DockerContainerState
  | 'not-created'
  | 'partial'
  | 'stale'
  | 'unavailable'

const dockerStateClasses = {
  success: { dot: 'bg-status-success', text: 'text-status-success' },
  warning: { dot: 'bg-status-warning', text: 'text-status-warning-text' },
  error: { dot: 'bg-destructive', text: 'text-destructive' },
  neutral: { dot: 'bg-muted-foreground/45', text: 'text-muted-foreground' }
}

function dockerStateTone(state: DockerTreeState): keyof typeof dockerStateClasses {
  switch (state) {
    case 'running':
      return 'success'
    case 'paused':
    case 'restarting':
    case 'partial':
    case 'stale':
    case 'unavailable':
      return 'warning'
    case 'dead':
      return 'error'
    case 'created':
    case 'exited':
    case 'unknown':
    case 'not-created':
      return 'neutral'
  }
}

export function containerStateDotClass(state: DockerContainerState): string {
  return dockerStateClasses[dockerStateTone(state)].dot
}

export function dockerTreeStateTextClass(state: DockerTreeState): string {
  return dockerStateClasses[dockerStateTone(state)].text
}

export function composeTreeState(containers: readonly DockerContainerInfo[]): DockerTreeState {
  const states = new Set(containers.map(({ state }) => state))
  if (states.size === 0) {
    return 'not-created'
  }
  if (states.has('running')) {
    return states.size === 1 ? 'running' : 'partial'
  }
  if (states.has('dead')) {
    return 'dead'
  }
  if (states.has('restarting')) {
    return 'restarting'
  }
  if (states.has('paused')) {
    return 'paused'
  }
  if (states.has('unknown')) {
    return 'unknown'
  }
  return states.has('exited') ? 'exited' : 'created'
}

export function dockerStateLabel(
  state: DockerTreeState,
  t: (key: string, defaultValue: string) => string
): string {
  switch (state) {
    case 'running':
      return t('ide.services.stateRunning', 'Running')
    case 'exited':
      return t('ide.services.stateExited', 'Exited')
    case 'paused':
      return t('ide.services.statePaused', 'Paused')
    case 'restarting':
      return t('ide.services.stateRestarting', 'Restarting')
    case 'created':
      return t('ide.services.stateCreated', 'Created')
    case 'dead':
      return t('ide.services.stateDead', 'Dead')
    case 'unknown':
      return t('ide.services.stateUnknown', 'Unknown')
    case 'not-created':
      return t('ide.services.stateNotCreated', 'Not created')
    case 'partial':
      return t('ide.services.statePartial', 'Partial')
    case 'stale':
      return t('ide.services.stateStale', 'Out of date')
    case 'unavailable':
      return t('ide.services.unavailable', 'Unavailable')
  }
}
