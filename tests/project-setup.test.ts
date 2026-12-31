import { describe, expect, test } from 'bun:test'
import { isEligibleDrop } from '../src/lib/board-drop'
import { SETUP_MAX_MS, setupFailure, setupState } from '../src/lib/project-setup'

const now = Date.parse('2026-12-29T12:00:00.000Z')
const at = (msAgo: number) => new Date(now - msAgo).toISOString()

describe('project setup', () => {
  test('a finished or unrecorded setup holds nothing back', () => {
    expect(setupState(undefined, now)).toBe('none')
    expect(setupState({ status: 'ready', at: at(0) }, now)).toBe('none')
  })

  test('a failed or interrupted setup has to run again', () => {
    expect(setupState({ status: 'error', at: at(0) }, now)).toBe('failed')
    expect(setupState({ status: 'interrupted', at: at(0) }, now)).toBe('failed')
    expect(setupState({ status: 'running', at: at(1_000) }, now)).toBe('running')
    expect(setupState({ status: 'running', at: at(SETUP_MAX_MS + 1) }, now)).toBe('failed')
  })

  test('the card says what failed and why', () => {
    const reason = setupFailure({ status: 'error', failed: ['Learning more about the project'], error: 'API key expired.', at: at(0) })
    expect(reason).toBe('Setup failed at: Learning more about the project. API key expired. Fix the cause, then run setup again before writing the first spec.')
    expect(setupFailure({ status: 'running', at: at(SETUP_MAX_MS + 1) })).toContain('interrupted')
  })

  test('dropping the card on Initialized reruns setup, and no later lane takes it', () => {
    const card = { recommendedAction: { step: 'setup', label: 'Rerun setup', tab: 'specs', reason: '' } }
    expect(isEligibleDrop(card, 'initialized')).toBe(true)
    expect(isEligibleDrop(card, 'specified')).toBe(false)
  })
})
