export type Notice = { id: string; title: string; body: string; publishedAt: string; expiresAt: string | null; children?: string[] }
export type NoticeFeed = { timeZone: string; notices: Notice[] }

export type Alert = { id: string; event: string; subject: string; body: string; createdAt: string; readAt: string | null }
export type Inbox = { timeZone: string; unread: number; notifications: Alert[] }

/** Said when something is marked read, so the header's count is read again. */
export const INBOX_CHANGED = "eclz:notifications"
