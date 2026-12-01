import { describe, expect, test } from 'bun:test'
import { isCredentialLinkError } from '../src/lib/deployment'

describe('targets invalidated by a credential are checked again', () => {
  test('credential and permission errors are recoverable by reconnecting', () => {
    expect(isCredentialLinkError('Railway rejected the credential. Reconnect Railway under Organization → Integrations.')).toBe(true)
    expect(isCredentialLinkError('The saved Railway credential can no longer be read. Reconnect Railway under Organization → Integrations.')).toBe(true)
    expect(isCredentialLinkError('This Railway credential is not permitted to access the target.')).toBe(true)
    expect(isCredentialLinkError('This Railway credential cannot view or release the selected target. Use a credential that can see the service and reconnect it.')).toBe(true)
  })

  test('a missing target still needs re-linking', () => {
    expect(isCredentialLinkError('The Railway project, service or environment was not found. Re-link the deployment target.')).toBe(false)
    expect(isCredentialLinkError(null)).toBe(false)
    expect(isCredentialLinkError(undefined)).toBe(false)
  })
})
