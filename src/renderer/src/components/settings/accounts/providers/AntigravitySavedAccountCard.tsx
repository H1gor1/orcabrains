import { Trash2 } from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'
import type { AntigravityAccountSummary } from '../../../../../../shared/agent-accounts/antigravity/antigravity-account-types'
import { AccountCard } from '../account-card'
import { AccountPauseButton } from '../account-pause-button'
import { AccountRowActionButton } from '../provider-account-list'

export function AntigravitySavedAccountCard({
  account,
  orderHandle,
  active,
  paused = false,
  adc,
  expiredTag,
  expired,
  cardError,
  signInAlert,
  note,
  busy,
  signInAgain,
  t,
  onSelect,
  onRemove,
  onTogglePause
}: {
  account: AntigravityAccountSummary
  orderHandle?: React.ReactNode
  active: boolean
  paused?: boolean
  adc: boolean
  expiredTag: string
  expired: boolean
  cardError: React.ReactNode
  signInAlert: React.ReactNode
  note: string | null
  busy: boolean
  signInAgain: React.ReactNode
  t: Translate
  onSelect: () => void
  onRemove: () => void
  onTogglePause?: () => void
}): React.JSX.Element {
  const pauseButton = onTogglePause ? (
    <AccountPauseButton paused={paused} disabled={busy} onToggle={onTogglePause} t={t} />
  ) : null
  const secondaryAction = expired ? (
    signInAgain
  ) : active ? null : (
    <AccountRowActionButton
      icon={<Trash2 className="size-3.5" />}
      label={t('accounts.antigravity.remove', 'Remove')}
      disabled={busy}
      destructive
      onClick={(event) => {
        event.stopPropagation()
        onRemove()
      }}
    />
  )
  return (
    <AccountCard
      orderHandle={orderHandle}
      title={account.email ?? t('accounts.antigravity.saved', 'Saved Google account')}
      active={active && !adc && !expired}
      paused={paused}
      attention={expired ? expiredTag : undefined}
      detail={
        cardError || (expired && signInAlert) || note ? (
          <div className="flex min-w-0 flex-col gap-0.5">
            {cardError ?? (expired ? signInAlert : null)}
            {note ? <span className="truncate">{note}</span> : null}
          </div>
        ) : undefined
      }
      onSelect={onSelect}
      selectDisabled={busy}
      actions={
        pauseButton || secondaryAction ? (
          <>
            {pauseButton}
            {secondaryAction}
          </>
        ) : null
      }
    />
  )
}
