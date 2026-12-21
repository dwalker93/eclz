import type { GuardianChange, GuardianDetail } from "./types"

const tidy = (s: string) => s.trim().replace(/\s+/g, " ")

export type GuardianEditState = { fullName: string; address: string; nic: string; email: string }
export type GuardianEditErrors = Partial<Record<keyof GuardianEditState, string>>

export const editStateOf = (g: GuardianDetail["guardian"]): GuardianEditState => ({ fullName: g.fullName, address: g.address ?? "", nic: g.nic ?? "", email: g.email ?? "" })

/**
 * The guardian's own details. Only fields that changed are sent, and an emptied optional field is sent as null. An empty result means nothing
 * changed, and the dialog keeps Save off. The email is checked the way the server does and stored in lower case.
 */
export function parseGuardianEdit(f: GuardianEditState, original: GuardianDetail["guardian"]): { ok: true; change: GuardianChange } | { ok: false; errors: GuardianEditErrors } {
  const errors: GuardianEditErrors = {}
  const name = tidy(f.fullName)
  if (!name) errors.fullName = "Enter the name."
  else if (name.length > 200) errors.fullName = "At most 200 characters."
  const address = tidy(f.address)
  if (address.length > 300) errors.address = "At most 300 characters."
  const nic = tidy(f.nic)
  if (nic.length > 20) errors.nic = "At most 20 characters."
  const email = f.email.trim().toLowerCase()
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = "Enter a valid email address."
  else if (email.length > 254) errors.email = "At most 254 characters."
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  // A field the person did not touch is never sent, even if tidying it (inner spaces, case) would change it; one they touched is sent tidied, unless
  // that gives back what is saved.
  const touched = (draft: string, saved: string | null) => draft !== (saved ?? "")
  const change: GuardianChange = {
    ...(touched(f.fullName, original.fullName) && name !== original.fullName ? { fullName: name } : {}),
    ...(touched(f.address, original.address) && address !== (original.address ?? "") ? { address: address || null } : {}),
    ...(touched(f.nic, original.nic) && nic !== (original.nic ?? "") ? { nic: nic || null } : {}),
    ...(touched(f.email, original.email) && email !== (original.email ?? "") ? { email: email || null } : {}),
  }
  return { ok: true, change }
}
