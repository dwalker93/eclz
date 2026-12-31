import { api, ApiError } from "@/lib/api-client"

export type TeacherItem = {
  id: string
  kind: "recording" | "file" | "physical_book"
  title: string
  description: string | null
  accessType: "course" | "free_registered" | "paid"
  price: string | null
  status: "draft" | "published" | "archived"
  externalUrl: string | null
  hasFile: boolean
  branches: { id: string; name: string }[]
  courses: { id: string; name: string; mine: boolean }[]
}
export type TeacherCourse = { id: string; name: string; status: string; branchId: string; branchName: string }
export type TeacherMaterials = { courses: TeacherCourse[]; items: TeacherItem[]; uploadsOn: boolean }

export const accessText: Record<TeacherItem["accessType"], string> = { course: "Course students", free_registered: "Free for registered students", paid: "For sale" }
export const itemStatusText: Record<TeacherItem["status"], string> = { draft: "Draft", published: "Published", archived: "Archived" }

export const MATERIAL_MAX = 50 * 1024 * 1024
export const MATERIAL_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
}
export const MATERIAL_HINT = "PDF, Word, PowerPoint or picture, up to 50 MB."
export const MATERIAL_ACCEPT = Object.entries(MATERIAL_TYPES).flatMap(([ext, type]) => [`.${ext}`, type]).join(",")

type Chosen = { name: string; type: string; size: number }

export function materialType(file: Chosen): string | null {
  if (file.type) return Object.values(MATERIAL_TYPES).includes(file.type) ? file.type : null
  return MATERIAL_TYPES[file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase()] ?? null
}

export function materialProblem(file: Chosen): string | undefined {
  if (!materialType(file)) return `This type of file can’t be used. ${MATERIAL_HINT}`
  if (file.size === 0) return "The file is empty."
  if (file.size > MATERIAL_MAX) return `The file is too large. ${MATERIAL_HINT}`
  return undefined
}

/** A web address a recording can point to. The server checks again. */
export function isWebLink(value: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

/** Sends a file to storage through a link the app gives, then has the app check and record it. */
export async function uploadMaterial(file: File): Promise<string> {
  const type = materialType(file)
  if (!type) throw new ApiError(400, "invalid_input", materialProblem(file)!)
  const link = await api<{ url: string; headers: Record<string, string>; token: string }>("/lecturer/content/uploads", { method: "POST", body: { type, size: file.size } })
  let sent: Response
  try {
    // No cookies go to storage: the link itself is the permission.
    sent = await fetch(link.url, { method: "PUT", headers: link.headers, body: file })
  } catch {
    throw new ApiError(0, "network", "The file could not be sent. Check your connection and try again.")
  }
  if (!sent.ok) throw new ApiError(sent.status, "upload_failed", "The file was refused. Try again.")
  return (await api<{ fileId: string }>("/lecturer/content/uploads/complete", { method: "POST", body: { token: link.token } })).fileId
}
