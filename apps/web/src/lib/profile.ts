export type StudentRecord = {
  studentNo: string
  fullName: string
  status: string
  dateOfBirth: string
  gender: string | null
  schoolName: string | null
  nic: string | null
  email: string | null
  phone: string | null
  branches: { name: string; isPrimary: boolean }[]
  grades: { grade: string; from: string; to: string | null }[]
  guardians: { fullName: string; relationship: string | null; phone: string | null; isPrimary: boolean }[]
}

export type GuardianRecord = {
  fullName: string
  nic: string | null
  phone: string | null
  email: string | null
  address: string | null
  children: { studentNo: string; fullName: string; relationship: string | null }[]
}

/** Stored words such as "female" or "active", as a label. */
export function labelled(value: string | null): string | null {
  return value ? value[0]!.toUpperCase() + value.slice(1).replaceAll("_", " ") : value
}

/** Up to two letters for the header, from the first and last words of a name. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const picked = words.length > 1 ? [words[0]!, words[words.length - 1]!] : words
  return picked.map((w) => Array.from(w)[0]!.toUpperCase()).join("")
}
