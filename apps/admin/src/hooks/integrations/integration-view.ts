export type IntegrationStatus = {
  sms: { configured: boolean; switchedOn: boolean; lastSentAt: string | null; failedRecently: number; unconfirmed: number }
  storage: { configured: boolean }
  jobs: { configured: boolean }
}

export type State = { label: string; tone: "good" | "bad" | "off" }

/** "Set up" says the settings are there, not that the service accepts them: only a sent message or a passed test shows that. */
export function smsState(sms: IntegrationStatus["sms"]): State {
  if (!sms.configured) return { label: "Not set up", tone: "bad" }
  return sms.switchedOn ? { label: "Set up and on", tone: "good" } : { label: "Set up, switched off", tone: "off" }
}

export const settingState = (configured: boolean): State => (configured ? { label: "Set up", tone: "good" } : { label: "Not set up", tone: "bad" })
