import { describe, expect, test } from "bun:test"

import { settingState, smsState } from "./integration-view"

const sms = { configured: true, switchedOn: true, lastSentAt: null, failedRecently: 0, unconfirmed: 0 }

describe("integration states", () => {
  test("SMS without its settings is not set up, whatever the switch says", () => {
    expect(smsState({ ...sms, configured: false }).label).toBe("Not set up")
    expect(smsState({ ...sms, switchedOn: false }).label).toBe("Set up, switched off")
    expect(smsState(sms).label).toBe("Set up and on")
  })

  test("a setting is there or it is not", () => {
    expect([settingState(true).tone, settingState(false).tone]).toEqual(["good", "bad"])
  })
})
