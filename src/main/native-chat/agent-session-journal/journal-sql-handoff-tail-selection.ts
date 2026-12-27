import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  nativeChatTaskListTool,
  normalizeNativeChatTaskList
} from '../../../shared/native-chat/input/task-lists/native-chat-task-list'
import { jsonBytes } from '../agent-session-wire/publication/history/json-string-shortening'
import type { JournalContinuedPayload } from './journal-reads'
import { fitOversizedItemToBudget } from './journal-sql-continuation-payload'
import { fitHandoffMessage } from './journal-sql-continuation-message'

export type Role = 'user' | 'assistant'
export type Candidate = {
  item: AgentJournalRenderItem
  taken: Pick<JournalContinuedPayload, 'field' | 'bytes'> | null
  bytes: number
  clipped: boolean
  role?: Role
  taskListFrame?: true
  ordinal: number
}

// Roughly what the hand-over text has room for: of one older message, and of all of them.
export const OLDER_MESSAGE_BYTES = 16 * 1024
export const EARLIER_MESSAGES_BYTES = 48 * 1024
// The hand-over text shows up to 2,000 characters of an output, and 8,000 of all tool calls.
const SHOWN_TOOL_ROWS = 4

export function isTaskListCandidate(candidate: Candidate): boolean {
  const { body } = candidate.item
  return (
    candidate.taskListFrame === true ||
    (body.kind === 'tool-call' &&
      body.state !== 'failed' &&
      nativeChatTaskListTool(body.name) !== null)
  )
}

/** The candidate within `allowance`, its message trimmed when it is larger. */
export function fitCandidate(candidate: Candidate, allowance: number): Candidate | null {
  if (candidate.bytes <= allowance) {
    return candidate
  }
  const item = fitHandoffMessage(candidate.item, allowance - 1)
  return item && { ...candidate, item, bytes: jsonBytes(item) + 1 }
}

/** The candidate within `allowance` when its text can be shortened that far; the original is kept. */
function shortenToolCandidate(candidate: Candidate, allowance: number): Candidate {
  const item = { ...candidate.item }
  return candidate.bytes > allowance && fitOversizedItemToBudget(item, allowance - 1)
    ? { ...candidate, item, bytes: jsonBytes(item) + 1, clipped: true }
    : candidate
}

export function selectHandoffTail(
  tail: Candidate[],
  user: Candidate | null,
  assistant: Candidate | null,
  earliest: Candidate | null,
  earlier: Candidate[],
  budget: number,
  droppedTaskListAt: number | null
): Candidate[] {
  const selected = new Map<string, Candidate>()
  let remaining = budget - 1
  const add = (candidate: Candidate | null, allowance: number, trim = false): void => {
    if (!candidate || selected.has(candidate.item.itemId)) {
      return
    }
    const fitted = trim || candidate.bytes <= allowance ? fitCandidate(candidate, allowance) : null
    if (fitted) {
      selected.set(fitted.item.itemId, fitted)
      remaining -= fitted.bytes
    }
  }
  const firstPrompt = earliest && earliest.item.itemId !== user?.item.itemId ? earliest : null
  if (firstPrompt) {
    add(
      firstPrompt,
      Math.min(firstPrompt.bytes, OLDER_MESSAGE_BYTES, Math.floor(remaining / 3)),
      true
    )
  }
  // Each role gets room if both are large, and may use what the other role doesn't need.
  const userAllowance = assistant
    ? Math.max(remaining - assistant.bytes, Math.floor(remaining / 2))
    : remaining
  add(user, userAllowance, true)
  add(assistant, remaining, true)
  // Older tool rows give way to messages; the few the hand-over text shows are shortened.
  const reservedFor = new Map<Candidate, number>()
  let reserved = 0
  if (earlier.length > 0) {
    const reserve = Math.min(EARLIER_MESSAGES_BYTES, Math.floor(remaining / 2))
    const waiting = tail.filter(({ role, item }) => role && !selected.has(item.itemId))
    for (const message of [...waiting, ...earlier]) {
      const share = Math.min(message.bytes, OLDER_MESSAGE_BYTES, reserve - reserved)
      reservedFor.set(message, share)
      reserved += share
    }
  }
  let shownTools = earlier.length > 0 ? SHOWN_TOOL_ROWS : 0
  let taskListDropped = false
  for (let index = 0; index < tail.length; index++) {
    if (droppedTaskListAt !== null && index >= droppedTaskListAt) {
      taskListDropped = true
    }
    const row = tail[index]!
    if (taskListDropped && isTaskListCandidate(row)) {
      continue
    }
    const before = selected.size
    reserved -= reservedFor.get(row) ?? 0
    const { kind } = row.item.body
    const shown = shownTools > 0 && (kind === 'tool-call' || kind === 'diff')
    if (row.role || isTaskListCandidate(row)) {
      add(row, remaining)
    } else if (shown) {
      const room = Math.max(remaining - reserved, Math.floor(remaining / 2))
      add(shortenToolCandidate(row, Math.floor(room / shownTools)), room)
    } else {
      add(row, index === 0 ? remaining : remaining - reserved)
    }
    shownTools -= Number(shown)
    const dropped = selected.size === before && !selected.has(row.item.itemId)
    if (
      isTaskListCandidate(row) &&
      (dropped ||
        (row.clipped &&
          row.item.body.kind === 'tool-call' &&
          normalizeNativeChatTaskList(row.item.body.name, row.item.body.input) === null))
    ) {
      taskListDropped = true
    }
  }
  for (const message of earlier) {
    add(message, remaining)
  }
  return [...selected.values()].sort(
    (a, b) =>
      a.item.sequence - b.item.sequence ||
      (a.item.sequenceIndex ?? 0) - (b.item.sequenceIndex ?? 0) ||
      a.ordinal - b.ordinal
  )
}
