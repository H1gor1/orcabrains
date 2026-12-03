import { useState } from 'react'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import type {
  ActivityBarPosition,
  ActiveRightSidebarTab
} from '../../../../../shared/ui-chrome/ui-chrome-types'
import type { CheckStatus } from '../../../../../shared/github/pull-requests/pull-request-types'
import { TopActivityOverflowMenu, type ActivityBarItem } from './activity-bar-buttons'
import { ActivityBarPositionMenuHost } from './lazy-activity-bar-position-menu'
import { SortableActivityButton } from './sortable-activity-button'
import { useActivityBarContextPlugin } from './use-activity-bar-context-plugin'

export function RightSidebarSideActivityBar({
  visibleItems,
  orderedItems,
  hiddenActiveItem,
  effectiveTab,
  selectActivityTab,
  checksStatus,
  rightSidebarOpen,
  inWorkbenchRail,
  swapSidebarPositions,
  setActivityBarPosition,
  isBotPage
}: {
  visibleItems: ActivityBarItem[]
  orderedItems: ActivityBarItem[]
  hiddenActiveItem: ActivityBarItem | undefined
  effectiveTab: ActiveRightSidebarTab
  selectActivityTab: (tab: ActiveRightSidebarTab, fromKeyboard: boolean) => void
  checksStatus: CheckStatus | 'cancelled' | null
  rightSidebarOpen: boolean
  inWorkbenchRail: boolean
  swapSidebarPositions: boolean
  setActivityBarPosition: (position: ActivityBarPosition) => void
  isBotPage: boolean
}): React.JSX.Element {
  const contextPlugin = useActivityBarContextPlugin()
  const [sideContextMenuOpen, setSideContextMenuOpen] = useState(false)

  const sideActivityBarIcons = visibleItems.map((item) => (
    <SortableActivityButton
      key={item.id}
      item={item}
      layout="side"
      active={rightSidebarOpen && effectiveTab === item.id}
      tooltipSide={inWorkbenchRail || swapSidebarPositions ? 'right' : 'left'}
      onClick={(fromKeyboard) => selectActivityTab(item.id, fromKeyboard)}
      statusIndicator={item.id === 'checks' ? checksStatus : null}
    />
  ))

  return (
    <ContextMenu onOpenChange={setSideContextMenuOpen}>
      <ContextMenuTrigger
        asChild
        onContextMenu={contextPlugin.onContextMenu}
        onPointerDown={contextPlugin.onPointerDown}
      >
        <div
          className={cn(
            'flex flex-col items-center w-10 min-w-[40px] bg-sidebar border-border',
            inWorkbenchRail
              ? ''
              : swapSidebarPositions
                ? 'border-r'
                : 'border-l side-activity-bar-windows-inset'
          )}
        >
          <TooltipProvider>
            <SortableContext
              items={visibleItems.map((item) => item.id)}
              strategy={verticalListSortingStrategy}
            >
              {sideActivityBarIcons}
            </SortableContext>
            {hiddenActiveItem && (
              <TopActivityOverflowMenu
                items={[hiddenActiveItem]}
                activeTab={effectiveTab}
                onSelect={selectActivityTab}
                checksStatus={checksStatus}
                arrangementItems={orderedItems}
                activityBarPosition="side"
                onChangeActivityBarPosition={setActivityBarPosition}
                isBotPage={isBotPage}
                showPositionOptions={!inWorkbenchRail}
              />
            )}
          </TooltipProvider>
        </div>
      </ContextMenuTrigger>
      <ActivityBarPositionMenuHost
        open={sideContextMenuOpen}
        showPositionOptions={!inWorkbenchRail}
        currentPosition="side"
        onChangePosition={setActivityBarPosition}
        pluginKey={contextPlugin.pluginKey}
        itemId={contextPlugin.itemId}
        items={orderedItems}
        isBotPage={isBotPage}
      />
    </ContextMenu>
  )
}
