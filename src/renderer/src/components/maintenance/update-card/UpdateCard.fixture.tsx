import { defineFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { NotificationCardStack } from '../../notifications/NotificationCardStack'
import { UpdateCard } from './UpdateCard'

export const available = defineFixture({
  width: 1280,
  store: {
    settings: { ...getDefaultSettings('/home/fixture'), uiLanguage: 'pt' },
    updateStatus: {
      state: 'available',
      version: '1.4.288',
      releaseUrl: 'https://github.com/H1gor1/orcabrains/releases/tag/orcabrains-v0.1.4',
      changelog: null
    },
    updateChangelog: null,
    updateCardCollapsed: false,
    dismissedUpdateVersion: null,
    updateReassuranceSeen: true
  },
  render: () => (
    <div className="h-[868px]">
      <NotificationCardStack>
        <UpdateCard />
      </NotificationCardStack>
    </div>
  )
})
