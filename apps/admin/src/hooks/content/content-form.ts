import type {
  ContentAccess,
  ContentDetail,
  ContentKind,
  CreateContentBody,
  UpdateContentBody,
} from "./types"
import { fileProblem } from "@/lib/upload"

export const TITLE_MAX = 200
export const DESCRIPTION_MAX = 2000
export const LINK_MAX = 500

export const creatableKinds: ContentKind[] = ["recording", "file", "physical_book"]

/** A book is always sold; nothing is sold while the content store is off. */
export function accessChoices(kind: ContentKind, storeOn: boolean): ContentAccess[] {
  const all: ContentAccess[] = kind === "physical_book" ? ["paid"] : ["course", "free_registered", "paid"]
  return all.filter((a) => storeOn || a !== "paid")
}

export type ContentForm = {
  lecturerId: string
  kind: ContentKind
  title: string
  description: string
  link: string
  /** The file of a new file item, sent when the form is saved. An existing item keeps its file. */
  file: File | null
  accessType: ContentAccess
  price: string
  branchIds: string[]
}

export type ContentErrors = Partial<Record<keyof ContentForm, string>>

export const newContentForm: ContentForm = {
  lecturerId: "",
  kind: "recording",
  title: "",
  description: "",
  link: "",
  file: null,
  accessType: "course",
  price: "",
  branchIds: [],
}

export const editForm = (d: ContentDetail): ContentForm => ({
  lecturerId: d.lecturerId,
  kind: d.kind,
  title: d.title,
  description: d.description ?? "",
  link: d.externalUrl ?? "",
  file: null,
  accessType: d.accessType,
  price: d.price ?? "",
  branchIds: d.branches.map((b) => b.id),
})

function linkError(link: string) {
  const v = link.trim()
  if (!v) return "Enter the link."
  if (v.length > LINK_MAX) return `Use at most ${LINK_MAX} characters.`
  try {
    const { protocol } = new URL(v)
    if (protocol === "http:" || protocol === "https:") return undefined
  } catch {
    /* reported below */
  }
  return "Enter a web address starting with http:// or https://."
}

function priceError(price: string) {
  const v = price.trim()
  return /^\d{1,10}(\.\d{1,2})?$/.test(v) && Number(v) > 0 ? undefined : "Enter an amount above zero."
}

/** `needsBranch` is for staff who hold the permission in some branches only: they cannot make an item listed nowhere. */
export function validateContent(
  form: ContentForm,
  mode: "create" | "edit",
  needsBranch = false
): ContentErrors {
  const errors: ContentErrors = {}
  const title = form.title.trim()
  if (!title) errors.title = "Enter a title."
  else if (title.length > TITLE_MAX) errors.title = `Use at most ${TITLE_MAX} characters.`
  if (form.description.trim().length > DESCRIPTION_MAX)
    errors.description = `Use at most ${DESCRIPTION_MAX} characters.`
  if (form.kind === "recording") {
    const e = linkError(form.link)
    if (e) errors.link = e
  }
  if (form.accessType === "paid") {
    const e = priceError(form.price)
    if (e) errors.price = e
  }
  if (mode === "create") {
    if (form.kind === "file") {
      const e = form.file ? fileProblem("content", form.file) : "Choose the file."
      if (e) errors.file = e
    }
    if (!form.lecturerId) errors.lecturerId = "Choose a lecturer."
    if (form.branchIds.length === 0 && (form.accessType !== "course" || needsBranch))
      errors.branchIds = "Choose at least one branch."
  }
  return errors
}

export function createContentBody(form: ContentForm, fileId?: string): CreateContentBody {
  const description = form.description.trim()
  return {
    lecturerId: form.lecturerId,
    kind: form.kind,
    title: form.title.trim(),
    accessType: form.accessType,
    branchIds: form.branchIds,
    ...(description ? { description } : {}),
    ...(form.kind === "recording" ? { externalUrl: form.link.trim() } : {}),
    ...(form.kind === "file" && fileId ? { fileId } : {}),
    ...(form.accessType === "paid" ? { price: form.price.trim() } : {}),
  }
}

/** Only what differs from the item as it was read, so an untouched field never overwrites someone else's change. */
export function updateContentBody(form: ContentForm, was: ContentDetail): UpdateContentBody {
  const body: UpdateContentBody = {}
  const title = form.title.trim()
  if (title !== was.title) body.title = title
  // Compared as typed: stored text may have spaces at its ends, and opening the form is not an edit.
  if (form.description !== (was.description ?? "")) {
    const description = form.description.trim()
    if (description !== (was.description ?? "")) body.description = description || null
  }
  if (was.kind === "recording" && form.link.trim() !== (was.externalUrl ?? ""))
    body.externalUrl = form.link.trim()
  if (was.accessType === "paid" && Number(form.price) !== Number(was.price)) body.price = form.price.trim()
  return body
}
