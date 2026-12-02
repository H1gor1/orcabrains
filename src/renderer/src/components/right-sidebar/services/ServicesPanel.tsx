import { useEffect } from 'react'
import { Bug, Container, SlidersHorizontal } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import {
  getBottomDockShortcutKeys,
  useIdeBottomDockStore
} from '@/components/ide-bottom-dock/ide-bottom-dock-state'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import { ProjectModulesSection } from './ProjectModulesSection'
import { javaModuleTarget } from './java-launch-configuration'
import {
  EMPTY_RUN_CONFIGURATIONS,
  useRunConfigurationsStore
} from '@/components/ide-run-toolbar/run-configuration-store'
import { resolveServiceWorkspace, type ServiceWorkspace } from './service-workspace'

export default function ServicesPanel(): React.JSX.Element {
  const t = useTranslate()
  const worktree = useActiveWorktree()
  const workspace = useAppStore(
    useShallow((state) =>
      worktree?.path ? resolveServiceWorkspace(state, worktree.id, worktree.path) : null
    )
  )
  if (!workspace) {
    return (
      <p className="px-3 py-3 text-sm text-muted-foreground">
        {worktree
          ? t('ide.services.unknownHost', 'Could not determine the workspace host.')
          : t('ide.services.selectWorkspace', 'Select a workspace to use Services.')}
      </p>
    )
  }
  return <WorkspaceServicesSidebar key={workspace.key} workspace={workspace} />
}

function WorkspaceServicesSidebar({
  workspace
}: {
  workspace: ServiceWorkspace
}): React.JSX.Element {
  const t = useTranslate()
  const debugAllowed =
    !workspace.environmentId && !workspace.connectionId && !isWslUncPath(workspace.path)
  const javaAvailable = debugAllowed && Boolean(window.api.javaDebug)

  const ensureWorkspaceLoaded = useRunConfigurationsStore((s) => s.ensureWorkspaceLoaded)
  const openEditDialog = useRunConfigurationsStore((s) => s.openEditDialog)
  const configurations = useRunConfigurationsStore(
    (s) => s.configurationsByWorkspace[workspace.key] ?? EMPTY_RUN_CONFIGURATIONS
  )
  const openDockTab = useIdeBottomDockStore((s) => s.openTab)

  useEffect(() => {
    ensureWorkspaceLoaded(workspace.key)
  }, [ensureWorkspaceLoaded, workspace.key])

  const servicesShortcutKeys = getBottomDockShortcutKeys('services')
  const debugShortcutKeys = getBottomDockShortcutKeys('debug')

  function configure(name = '', directory = '', command = ''): void {
    openEditDialog(workspace.key, {
      draft: {
        id: createNonSecureContextUuid(),
        name,
        directory,
        command,
        kind: 'shell'
      }
    })
  }

  function configureJava(name = '', directory = '', kind?: 'Maven' | 'Gradle'): void {
    openEditDialog(workspace.key, {
      draft: {
        id: createNonSecureContextUuid(),
        name,
        directory,
        command: '',
        kind: 'spring-boot',
        java: javaModuleTarget(kind)
      }
    })
  }

  return (
    <div className="scrollbar-sleek h-full overflow-y-auto">
      <section className="space-y-2 border-b px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
            {t('ide.services.toolWindows', 'Tool Windows')}
          </h2>
          <span className="text-xs tabular-nums text-muted-foreground">
            {t('ide.services.configurationCount', '{{count}} saved', {
              count: configurations.length
            })}
          </span>
        </div>

        <div className="flex flex-col gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-between"
            onClick={() => openDockTab('services')}
          >
            <span className="flex items-center gap-2">
              <Container className="size-3.5" />
              {t('ide.services.openServices', 'Open Services')}
            </span>
            <ShortcutKeyCombo keys={servicesShortcutKeys} size="compact" />
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-between"
            onClick={() => openDockTab('debug')}
          >
            <span className="flex items-center gap-2">
              <Bug className="size-3.5" />
              {t('ide.services.openDebugPanel', 'Open Debug')}
            </span>
            <ShortcutKeyCombo keys={debugShortcutKeys} size="compact" />
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="justify-start"
            onClick={() => openEditDialog(workspace.key)}
          >
            <SlidersHorizontal className="size-3.5" />
            {t('ide.toolbar.editConfigurations', 'Edit Configurations…')}
          </Button>
        </div>
      </section>

      <ProjectModulesSection
        workspace={workspace}
        onConfigure={configure}
        onConfigureJava={javaAvailable ? configureJava : undefined}
      />
    </div>
  )
}
