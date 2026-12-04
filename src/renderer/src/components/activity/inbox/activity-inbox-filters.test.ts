import { describe, expect, it } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type { AgentPaneThread } from '../threads/activity-thread-types'
import {
  makeStatusEntry,
  makeTerminalTab,
  makeWorktree
} from '../threads/activity-thread-projection.test-fixture'
import type { ActivityInboxEntry } from './activity-inbox-entries'
import {
  matchesActivityInboxSearch,
  matchesActivityInboxStatusFilter
} from './activity-inbox-filters'

function makeBot(name: string): Bot {
  return {
    id: 'bot-1',
    name,
    hostId: 'local',
    folder: 'bot-1',
    folderWorkspaceId: 'fw-bot-1',
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1_000,
    updatedAt: 1_000
  }
}

function makeAgentEntry(
  overrides: {
    state?: 'done' | 'waiting' | 'blocked'
    outcome?: 'success' | 'failure'
    paneTitle?: string
    responsePreview?: string
    branch?: string
    displayName?: string
    ask?: boolean
    todo?: true
    read?: boolean
    botName?: string
  } = {}
): ActivityInboxEntry {
  const state = overrides.state ?? 'done'
  const paneTitle = overrides.paneTitle ?? 'PR 55196 stable QA lead'
  const paneEntry = makeStatusEntry('tab-1:leaf-1', {
    state,
    prompt: 'Check build logs',
    updatedAt: 1_000,
    stateStartedAt: 900,
    ...(overrides.outcome
      ? {
          mainAgent: {
            state: 'done',
            outcome: overrides.outcome,
            stateStartedAt: 900
          }
        }
      : {})
  })
  const worktree = makeWorktree(
    'repo::wt',
    'repo',
    overrides.displayName ?? 'qa-pr-55196-mac-stable-qg',
    {
      path: '/tmp/wt',
      branch: overrides.branch ?? 'qa-pr-55196-mac-stable-qg'
    }
  )
  const thread: AgentPaneThread = {
    paneKey: 'tab-1:leaf-1',
    paneTitle,
    worktree,
    repo: null,
    tab: makeTerminalTab('tab-1', worktree.id, paneTitle),
    agentType: 'claude',
    currentAgentState: state === 'done' ? null : state,
    currentAgentEntry: state === 'done' ? null : paneEntry,
    paneEntry,
    responsePreview: overrides.responsePreview ?? 'The seeded chat is running on the Linux host.',
    latestTimestamp: 1_000,
    latestEvent: null,
    events: [],
    unread: !(overrides.read ?? false)
  }

  return {
    kind: 'agent',
    key: 'agent:tab-1:leaf-1',
    at: 1_000,
    thread,
    ask: overrides.ask ?? false,
    read: overrides.read ?? false,
    ...(overrides.todo ? { todo: true } : {}),
    bot: overrides.botName ? makeBot(overrides.botName) : null
  }
}

describe('matchesActivityInboxStatusFilter', () => {
  it('matches all entries for "all"', () => {
    const done = makeAgentEntry({ state: 'done' })
    const failed = makeAgentEntry({ state: 'done', outcome: 'failure' })
    const waiting = makeAgentEntry({ state: 'waiting', ask: true, todo: true })
    expect(matchesActivityInboxStatusFilter(done, 'all')).toBe(true)
    expect(matchesActivityInboxStatusFilter(failed, 'all')).toBe(true)
    expect(matchesActivityInboxStatusFilter(waiting, 'all')).toBe(true)
  })

  it('distinguishes done, failed, and attention agent rows', () => {
    const done = makeAgentEntry({ state: 'done' })
    const failed = makeAgentEntry({ state: 'done', outcome: 'failure' })
    const waiting = makeAgentEntry({ state: 'waiting', ask: true, todo: true })

    expect(matchesActivityInboxStatusFilter(done, 'done')).toBe(true)
    expect(matchesActivityInboxStatusFilter(done, 'failed')).toBe(false)
    expect(matchesActivityInboxStatusFilter(done, 'attention')).toBe(false)

    expect(matchesActivityInboxStatusFilter(failed, 'failed')).toBe(true)
    expect(matchesActivityInboxStatusFilter(failed, 'done')).toBe(false)
    expect(matchesActivityInboxStatusFilter(failed, 'attention')).toBe(false)

    expect(matchesActivityInboxStatusFilter(waiting, 'attention')).toBe(true)
    expect(matchesActivityInboxStatusFilter(waiting, 'done')).toBe(false)
    expect(matchesActivityInboxStatusFilter(waiting, 'failed')).toBe(false)
  })

  it('classifies bot items and access requests under attention', () => {
    const itemEntry: ActivityInboxEntry = {
      kind: 'item',
      key: 'item:1',
      at: 1_000,
      read: false,
      bot: makeBot('Eng - Jeff Dean'),
      item: {
        uid: 'u1',
        number: 42,
        owner: { botId: 'bot-1', name: 'Eng - Jeff Dean' },
        title: 'Review PR #42',
        description: null,
        doneMeans: null,
        status: 'needs_you',
        chat: { id: 'chat-1', kind: 'home', title: null },
        madeBy: null,
        question: null,
        closeNote: null,
        wait: null,
        links: [],
        version: 1,
        lastEventId: 'e1',
        othersLastEventId: 'e1',
        snoozedUntil: null,
        lastActivityAt: 1_000,
        createdAt: 1_000,
        updatedAt: 1_000,
        closedAt: null
      }
    }
    const accessEntry: ActivityInboxEntry = {
      kind: 'access',
      key: 'access:1',
      at: 1_000,
      bot: null,
      request: {
        hostId: 'local',
        requestId: 'r1',
        botId: 'bot-1',
        source: 'slack',
        workspaceId: 'T1',
        workspaceName: 'Acme',
        createdAt: 1_000,
        expiresAt: 2_000,
        requester: { id: 'U1', name: 'Brennan', handle: 'brennan', detail: 'Brennan' }
      }
    }

    expect(matchesActivityInboxStatusFilter(itemEntry, 'attention')).toBe(true)
    expect(matchesActivityInboxStatusFilter(itemEntry, 'done')).toBe(false)
    expect(matchesActivityInboxStatusFilter(accessEntry, 'attention')).toBe(true)
    expect(matchesActivityInboxStatusFilter(accessEntry, 'failed')).toBe(false)
  })
})

describe('matchesActivityInboxSearch', () => {
  it('matches case-insensitively across title, preview, branch, and bot name', () => {
    const entry = makeAgentEntry({
      paneTitle: 'PR 55196 stable QA lead',
      responsePreview: 'The seeded chat is running on the Linux host.',
      branch: 'qa-pr-55196-mac-stable-qg',
      botName: 'QA Bot'
    })

    expect(matchesActivityInboxSearch(entry, '')).toBe(true)
    expect(matchesActivityInboxSearch(entry, '55196')).toBe(true)
    expect(matchesActivityInboxSearch(entry, 'linux host')).toBe(true)
    expect(matchesActivityInboxSearch(entry, 'mac-stable')).toBe(true)
    expect(matchesActivityInboxSearch(entry, 'qa bot')).toBe(true)
    expect(matchesActivityInboxSearch(entry, 'unrelated-term')).toBe(false)
  })
})
