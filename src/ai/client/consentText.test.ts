import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CONSENT_VERSION } from '../../../shared/ai/limits.ts'
import { CONSENT_INTRO, CONSENT_POINTS } from '../../components/ai/copy'

/**
 * Pins the consent text to CONSENT_VERSION. When this fails, the consent sheet changed: bump CONSENT_VERSION in
 * shared/ai/limits.ts if the new text has reached a deployed build (every device is then asked again), and record
 * the new version and hash here. Version 2 is the text corrected in 76deda9 and ec39fe4.
 */
const PINNED = { version: 2, sha256: 'a0be3c53cef5cbd7131612e936a097e039005cbad90bc71fe2641736a42d16cc' }

function consentHash(): string {
  return createHash('sha256').update(JSON.stringify({ intro: CONSENT_INTRO, points: CONSENT_POINTS }), 'utf8').digest('hex')
}

describe('consent text and version', () => {
  it('the consent text is the one pinned to the current CONSENT_VERSION', () => {
    expect({ version: CONSENT_VERSION, sha256: consentHash() }).toEqual(PINNED)
  })
})
