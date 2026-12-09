import { isCalendarDay } from "@/hooks/courses/program-form"
import type {
  GuardianLinkInput,
  RegisterStudentInput,
  StudentDetail,
  StudentEdit,
} from "./types"

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const tidy = (s: string) => s.trim().replace(/\s+/g, " ")

export type GuardianRowState = {
  key: number
  fullName: string
  phone: string
  relationship: string
  address: string
}
export type GuardianRowErrors = Partial<
  Record<"fullName" | "phone" | "relationship" | "address", string>
>

export type RegisterFormState = {
  branchId: string
  fullName: string
  dateOfBirth: string
  gender: string
  schoolName: string
  nic: string
  contactEmail: string
  contactPhone: string
  gradeLevelId: string
  giveLogin: boolean
  loginEmail: string
  loginUsername: string
  guardians: GuardianRowState[]
  /** The `key` of the guardian marked primary. */
  primaryKey: number | null
}
export type RegisterFormErrors = {
  branchId?: string
  fullName?: string
  dateOfBirth?: string
  gender?: string
  schoolName?: string
  nic?: string
  contactEmail?: string
  contactPhone?: string
  login?: string
  loginEmail?: string
  loginUsername?: string
  guardians?: Record<number, GuardianRowErrors>
}

export const MAX_GUARDIANS = 5

export const emptyGuardianRow = (key: number): GuardianRowState => ({
  key,
  fullName: "",
  phone: "",
  relationship: "",
  address: "",
})

export function emptyRegisterForm(branchId = ""): RegisterFormState {
  return {
    branchId,
    fullName: "",
    dateOfBirth: "",
    gender: "",
    schoolName: "",
    nic: "",
    contactEmail: "",
    contactPhone: "",
    gradeLevelId: "",
    giveLogin: false,
    loginEmail: "",
    loginUsername: "",
    guardians: [],
    primaryKey: null,
  }
}

function textLimits(
  f: { gender: string; schoolName: string; nic: string; contactPhone: string },
  errors: RegisterFormErrors
) {
  if (tidy(f.gender).length > 20) errors.gender = "At most 20 characters."
  if (tidy(f.schoolName).length > 200)
    errors.schoolName = "At most 200 characters."
  if (tidy(f.nic).length > 30) errors.nic = "At most 30 characters."
  if (tidy(f.contactPhone).length > 30)
    errors.contactPhone = "At most 30 characters."
}

/** `today` is the organization's day (YYYY-MM-DD), so a birth date in the future is caught here; the server decides the guardian age rule. */
export function parseRegisterForm(
  f: RegisterFormState,
  today: string
):
  | { ok: true; input: RegisterStudentInput }
  | { ok: false; errors: RegisterFormErrors } {
  const errors: RegisterFormErrors = {}
  if (!f.branchId) errors.branchId = "Choose the branch."
  const name = tidy(f.fullName)
  if (!name) errors.fullName = "Enter the student's name."
  else if (name.length > 200) errors.fullName = "At most 200 characters."
  if (!f.dateOfBirth) errors.dateOfBirth = "Enter the date of birth."
  else if (!isCalendarDay(f.dateOfBirth))
    errors.dateOfBirth = "Enter a real date."
  else if (f.dateOfBirth > today)
    errors.dateOfBirth = "The date of birth cannot be in the future."
  textLimits(f, errors)
  const email = f.contactEmail.trim()
  if (email && (!EMAIL.test(email) || email.length > 200))
    errors.contactEmail = "Enter a valid email address."

  const loginEmail = f.loginEmail.trim()
  const loginUsername = f.loginUsername.trim()
  if (f.giveLogin) {
    if (!loginEmail && !loginUsername)
      errors.login = "Give an email, a username, or both."
    if (loginEmail && (!EMAIL.test(loginEmail) || loginEmail.length > 200))
      errors.loginEmail = "Enter a valid email address."
    if (loginUsername) {
      if (loginUsername.length < 3 || loginUsername.length > 60)
        errors.loginUsername = "A username is 3 to 60 characters."
      else if (loginUsername.includes("@"))
        errors.loginUsername = "A username cannot contain @."
      else if (loginUsername.toLowerCase().startsWith("parent-"))
        errors.loginUsername =
          'Usernames starting with "parent-" are reserved for parent logins.'
    }
  }

  const rowErrors: Record<number, GuardianRowErrors> = {}
  const phones = new Set<string>()
  for (const g of f.guardians) {
    const e: GuardianRowErrors = {}
    if (!tidy(g.fullName)) e.fullName = "Enter the name."
    else if (tidy(g.fullName).length > 200)
      e.fullName = "At most 200 characters."
    const phone = g.phone.trim()
    if (!phone) e.phone = "Enter the phone number."
    else if (phone.length < 5 || phone.length > 30)
      e.phone = "Enter a valid phone number."
    else {
      const digits = phoneKey(phone)
      if (phones.has(digits))
        e.phone = "This number is already on another guardian."
      phones.add(digits)
    }
    if (tidy(g.relationship).length > 50)
      e.relationship = "At most 50 characters."
    if (tidy(g.address).length > 300) e.address = "At most 300 characters."
    if (Object.keys(e).length > 0) rowErrors[g.key] = e
  }
  if (Object.keys(rowErrors).length > 0) errors.guardians = rowErrors

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  const primary =
    f.guardians.find((g) => g.key === f.primaryKey) ?? f.guardians[0]
  const optional = (v: string) => (tidy(v) ? { v: tidy(v) } : null)
  const gender = optional(f.gender)
  const school = optional(f.schoolName)
  const nic = optional(f.nic)
  const phone = optional(f.contactPhone)
  return {
    ok: true,
    input: {
      branchId: f.branchId,
      fullName: name,
      dateOfBirth: f.dateOfBirth,
      ...(f.gradeLevelId ? { gradeLevelId: f.gradeLevelId } : {}),
      ...(gender ? { gender: gender.v } : {}),
      ...(school ? { schoolName: school.v } : {}),
      ...(nic ? { nic: nic.v } : {}),
      ...(email ? { contactEmail: email } : {}),
      ...(phone ? { contactPhone: phone.v } : {}),
      ...(f.giveLogin
        ? {
            login: {
              ...(loginEmail ? { email: loginEmail } : {}),
              ...(loginUsername ? { username: loginUsername } : {}),
            },
          }
        : {}),
      ...(f.guardians.length > 0
        ? {
            guardians: f.guardians.map((g) => ({
              fullName: tidy(g.fullName),
              phone: g.phone.trim(),
              address: tidy(g.address),
              ...(tidy(g.relationship)
                ? { relationship: tidy(g.relationship) }
                : {}),
              isPrimary: g === primary,
            })),
          }
        : {}),
    },
  }
}

export type ProfileFormState = {
  fullName: string
  dateOfBirth: string
  gender: string
  schoolName: string
  nic: string
  contactEmail: string
  contactPhone: string
  status: string
}
export type ProfileFormErrors = Partial<Record<keyof ProfileFormState, string>>

export const profileFormFrom = (
  s: StudentDetail["student"]
): ProfileFormState => ({
  fullName: s.fullName,
  dateOfBirth: s.dateOfBirth ?? "",
  gender: s.gender ?? "",
  schoolName: s.schoolName ?? "",
  nic: s.nic ?? "",
  contactEmail: s.contactEmail ?? "",
  contactPhone: s.contactPhone ?? "",
  status: s.status,
})

/** Only what changed; an optional field cleared becomes null. An empty `input` means nothing changed. */
export function parseProfileEdit(
  f: ProfileFormState,
  original: StudentDetail["student"],
  today: string
): { ok: true; input: StudentEdit } | { ok: false; errors: ProfileFormErrors } {
  const errors: ProfileFormErrors = {}
  const name = tidy(f.fullName)
  if (!name) errors.fullName = "Enter the student's name."
  else if (name.length > 200) errors.fullName = "At most 200 characters."
  if (!f.dateOfBirth) errors.dateOfBirth = "Enter the date of birth."
  else if (!isCalendarDay(f.dateOfBirth))
    errors.dateOfBirth = "Enter a real date."
  else if (f.dateOfBirth > today)
    errors.dateOfBirth = "The date of birth cannot be in the future."
  const limits: RegisterFormErrors = {}
  textLimits(f, limits)
  Object.assign(errors, limits)
  const email = f.contactEmail.trim()
  if (email && (!EMAIL.test(email) || email.length > 200))
    errors.contactEmail = "Enter a valid email address."
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  const same = (a: string, b: string | null) => a === (b ?? "")
  const clearable = (v: string) => (v ? v : null)
  const input: StudentEdit = {
    ...(name !== original.fullName ? { fullName: name } : {}),
    ...(f.dateOfBirth !== (original.dateOfBirth ?? "")
      ? { dateOfBirth: f.dateOfBirth }
      : {}),
    ...(!same(tidy(f.gender), original.gender)
      ? { gender: clearable(tidy(f.gender)) }
      : {}),
    ...(!same(tidy(f.schoolName), original.schoolName)
      ? { schoolName: clearable(tidy(f.schoolName)) }
      : {}),
    ...(!same(tidy(f.nic), original.nic)
      ? { nic: clearable(tidy(f.nic)) }
      : {}),
    ...(!same(email, original.contactEmail)
      ? { contactEmail: clearable(email) }
      : {}),
    ...(!same(tidy(f.contactPhone), original.contactPhone)
      ? { contactPhone: clearable(tidy(f.contactPhone)) }
      : {}),
    ...(f.status !== original.status
      ? { status: f.status as StudentEdit["status"] }
      : {}),
  }
  return { ok: true, input }
}

export type GuardianFormState = {
  fullName: string
  phone: string
  relationship: string
  address: string
  primary: boolean
}
export type GuardianFormErrors = Partial<
  Record<keyof GuardianFormState, string>
>

/** Linking a guardian to an existing student. A known phone number links the guardian already on record, not a copy. */
export function parseGuardianLink(
  f: GuardianFormState
):
  | { ok: true; input: GuardianLinkInput }
  | { ok: false; errors: GuardianFormErrors } {
  const errors: GuardianFormErrors = {}
  if (!tidy(f.fullName)) errors.fullName = "Enter the name."
  else if (tidy(f.fullName).length > 200)
    errors.fullName = "At most 200 characters."
  const phone = f.phone.trim()
  if (!phone) errors.phone = "Enter the phone number."
  else if (phone.length < 5 || phone.length > 30)
    errors.phone = "Enter a valid phone number."
  if (tidy(f.relationship).length > 50)
    errors.relationship = "At most 50 characters."
  if (tidy(f.address).length > 300) errors.address = "At most 300 characters."
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    input: {
      fullName: tidy(f.fullName),
      phone,
      address: tidy(f.address) || null,
      relationship: tidy(f.relationship) || null,
      ...(f.primary ? { isPrimary: true } : {}),
    },
  }
}

export type GuardianEditState = {
  fullName: string
  address: string
  relationship: string
}
export type GuardianEditChange = {
  guardian?: { fullName?: string; address?: string | null }
  link?: { relationship: string | null }
}

/** The parent's own details and this student's relationship are two records: the result says which changed. Empty means nothing changed. */
export function parseGuardianEdit(
  f: GuardianEditState,
  original: StudentDetail["guardians"][number]
):
  | { ok: true; change: GuardianEditChange }
  | { ok: false; errors: Partial<Record<keyof GuardianEditState, string>> } {
  const errors: Partial<Record<keyof GuardianEditState, string>> = {}
  const name = tidy(f.fullName)
  if (!name) errors.fullName = "Enter the name."
  else if (name.length > 200) errors.fullName = "At most 200 characters."
  if (tidy(f.address).length > 300) errors.address = "At most 300 characters."
  if (tidy(f.relationship).length > 50)
    errors.relationship = "At most 50 characters."
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  const address = tidy(f.address)
  const rel = tidy(f.relationship)
  const guardian = {
    ...(name !== original.fullName ? { fullName: name } : {}),
    ...(address !== (original.address ?? "")
      ? { address: address || null }
      : {}),
  }
  const change: GuardianEditChange = {
    ...(Object.keys(guardian).length > 0 ? { guardian } : {}),
    ...(rel !== (original.relationship ?? "")
      ? { link: { relationship: rel || null } }
      : {}),
  }
  return { ok: true, change }
}

/**
 * The number as the server compares it (Sri Lankan numbers: 0771234567, 771234567 and +94 77 123 4567 are one number). Anything the server's rules do not
 * recognise falls back to its digits, and the server decides whether it is valid.
 */
export function phoneKey(raw: string): string {
  const digits = raw.replace(/\D/g, "")
  if (/^94\d{9}$/.test(digits)) return digits
  if (/^0\d{9}$/.test(digits)) return `94${digits.slice(1)}`
  if (/^\d{9}$/.test(digits)) return `94${digits}`
  return digits
}

/** A guardian phone number change: five to 30 characters; the server checks that it is a Sri Lankan number. */
export function parsePhone(
  raw: string
): { ok: true; phone: string } | { ok: false; error: string } {
  const phone = raw.trim()
  if (!phone) return { ok: false, error: "Enter the phone number." }
  if (phone.length < 5 || phone.length > 30)
    return { ok: false, error: "Enter a valid phone number." }
  return { ok: true, phone }
}
