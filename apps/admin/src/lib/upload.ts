import { api, ApiError } from "@/lib/api-client"

/** Uploading a file: ask the app for a link, send the file straight to storage with it, then have the app check and record it. */

const MB = 1024 * 1024
const IMAGES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" }
const PDF: Record<string, string> = { pdf: "application/pdf" }
const OFFICE: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
}

/** The server holds the same limits and checks them again; these only save a pointless upload. */
export const UPLOAD_RULES = {
  content: { max: 50 * MB, types: { ...PDF, ...OFFICE, ...IMAGES }, hint: "PDF, Word, PowerPoint or image, up to 50 MB." },
  payout_proof: { max: 5 * MB, types: { ...PDF, ...IMAGES }, hint: "PDF or image, up to 5 MB." },
  question_image: { max: 5 * MB, types: IMAGES, hint: "PNG, JPEG or WebP, up to 5 MB." },
} satisfies Record<string, { max: number; types: Record<string, string>; hint: string }>

export type UploadPurpose = keyof typeof UPLOAD_RULES
type Chosen = { name: string; type: string; size: number }

/** The type to send, or null if it may not be uploaded here. Some computers give no type for Word or PowerPoint files, so the name decides then. */
export function uploadType(purpose: UploadPurpose, file: Chosen): string | null {
  const types: Record<string, string> = UPLOAD_RULES[purpose].types
  if (file.type) return Object.values(types).includes(file.type) ? file.type : null
  return types[file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase()] ?? null
}

export function fileProblem(purpose: UploadPurpose, file: Chosen): string | undefined {
  if (!uploadType(purpose, file)) return `This type of file can’t be used here. ${UPLOAD_RULES[purpose].hint}`
  if (file.size === 0) return "The file is empty."
  if (file.size > UPLOAD_RULES[purpose].max) return `The file is too large. ${UPLOAD_RULES[purpose].hint}`
  return undefined
}

export const acceptFor = (purpose: UploadPurpose) =>
  Object.entries(UPLOAD_RULES[purpose].types)
    .flatMap(([extension, type]) => [`.${extension}`, type])
    .join(",")

/** Returns the id of the recorded file. */
export async function uploadFile(purpose: UploadPurpose, file: File): Promise<string> {
  const type = uploadType(purpose, file)
  if (!type) throw new ApiError(400, "invalid_input", fileProblem(purpose, file)!)
  const link = await api<{ url: string; headers: Record<string, string>; token: string }>("/admin/uploads", {
    method: "POST",
    body: { purpose, type, size: file.size },
  })
  let sent: Response
  try {
    // No cookies go to storage: the link itself is the permission.
    sent = await fetch(link.url, { method: "PUT", headers: link.headers, body: file })
  } catch {
    throw new ApiError(0, "network", "The file could not be sent. Check your connection and try again.")
  }
  if (!sent.ok) throw new ApiError(sent.status, "upload_failed", "File storage refused the file. Try again.")
  return (await api<{ fileId: string }>("/admin/uploads/complete", { method: "POST", body: { token: link.token } })).fileId
}

/** Remembers the last file sent, so saving again after a refused save does not send it a second time. */
export function rememberingUploader(purpose: UploadPurpose, send: typeof uploadFile = uploadFile) {
  let last: { file: File; id: string } | null = null
  return async (file: File) => {
    if (last?.file !== file) last = { file, id: await send(purpose, file) }
    return last.id
  }
}
