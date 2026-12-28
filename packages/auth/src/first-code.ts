import { createHmac, randomInt } from "node:crypto"

/** How long a parent's first sign-in code works. */
export const FIRST_CODE_MINUTES = 10

/** The code itself is only ever in the SMS: the database holds this, which is useless without the server secret. */
export const firstCodeMac = (secret: string, userId: string, phone: string, code: string) =>
  createHmac("sha256", secret).update(`first-code:${userId}:${phone}:${code}`).digest("base64url")

export const firstCodeIdentifier = (userId: string) => `first-code:${userId}`

export const newFirstCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0")

export const firstCodeMessage = (code: string) =>
  `Your sign-in code is ${code}. It works for ${FIRST_CODE_MINUTES} minutes. Do not share it with anyone.`
