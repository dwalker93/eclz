export type ExternalChannel = "sms" | "email" | "push"
export type Channel = "in_app" | ExternalChannel
export type Status = "queued" | "sending" | "sent" | "failed" | "unconfirmed"
export type SentEvent = "attendance_marked" | "class_cancelled" | "exam_published" | "installment_due" | "installment_overdue"

export type DeliveryRow = {
  id: string
  attempts: number
  attemptedAt: string | null
  attemptedTo: string | null
  attemptedSubject: string | null
  attemptedBody: string | null
  event: string
  channel: Channel
  status: Status
  eventKey: string
  createdAt: string
  sentAt: string | null
  readAt: string | null
  error: string | null
  recipient: string
  address: string | null
  message: { subject: string; body: string }
}

export type DeliveryPage = {
  notifications: DeliveryRow[]
  total: number
  summary: { total: number; waiting: number; failed: number; unconfirmed: number }
  timezone: string
}

export type ChannelState = { channel: ExternalChannel; moduleOn: boolean; available: boolean; enabled: boolean }

export type Template = {
  event: SentEvent
  channel: ExternalChannel
  subject: string | null
  body: string
  defaultSubject: string | null
  defaultBody: string
  custom: boolean
  placeholders: string[]
}

export type DeliveryParams = { search: string; channel: string; status: string; event: string; page: number }
