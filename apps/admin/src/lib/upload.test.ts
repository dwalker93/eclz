import { afterEach, describe, expect, test } from "bun:test"

import { PURPOSES } from "../../../../packages/api/src/files"
import { acceptFor, fileProblem, rememberingUploader, UPLOAD_RULES, uploadFile, uploadType, type UploadPurpose } from "./upload"

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
const file = (name: string, type: string, size = 10) => ({ name, type, size })

describe("what may be uploaded", () => {
  test("the screen's limits and types are the server's", () => {
    // Payment slips are sent through the portals, not from the admin app.
    expect(Object.keys(UPLOAD_RULES).sort()).toEqual(Object.keys(PURPOSES).filter((p) => p !== "payment_slip").sort())
    for (const purpose of Object.keys(UPLOAD_RULES) as UploadPurpose[]) {
      expect(UPLOAD_RULES[purpose].max).toBe(PURPOSES[purpose].max)
      expect([...new Set(Object.values(UPLOAD_RULES[purpose].types))].sort()).toEqual(Object.keys(PURPOSES[purpose].types).sort())
    }
  })
  test("the type comes from the computer, or from the name when it gives none", () => {
    expect(uploadType("content", file("a.pdf", "application/pdf"))).toBe("application/pdf")
    expect(uploadType("content", file("Notes.DOCX", ""))).toBe(DOCX)
    expect(uploadType("content", file("a.pdf", "text/html"))).toBeNull()
    expect(uploadType("payout_proof", file("a.docx", ""))).toBeNull()
    expect(uploadType("question_image", file("a.pdf", "application/pdf"))).toBeNull()
  })
  test("type, emptiness and size", () => {
    expect(fileProblem("payout_proof", file("a.pdf", "application/pdf", 5 * 1024 * 1024))).toBeUndefined()
    expect(fileProblem("payout_proof", file("a.pdf", "application/pdf", 5 * 1024 * 1024 + 1))).toContain("too large")
    expect(fileProblem("payout_proof", file("a.pdf", "application/pdf", 0))).toContain("empty")
    expect(fileProblem("question_image", file("a.gif", "image/gif"))).toContain("type")
    expect(acceptFor("question_image")).toContain(".jpg")
    expect(acceptFor("question_image")).not.toContain("pdf")
  })
})

const real = globalThis.fetch
afterEach(() => {
  globalThis.fetch = real
})

/** Answers the three requests of an upload, noting each. */
function answer(storage: () => Response) {
  const seen: { url: string; init: RequestInit }[] = []
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    seen.push({ url, init })
    if (url === "/api/v1/admin/uploads")
      return Response.json({ url: "https://store.example/tmp/1", headers: { "content-type": "application/pdf" }, token: "t1" })
    if (url === "/api/v1/admin/uploads/complete") return Response.json({ fileId: "f1" }, { status: 201 })
    return storage()
  }) as typeof fetch
  return seen
}

describe("uploading", () => {
  const pdf = new File(["%PDF-1.7"], "slip.pdf", { type: "application/pdf" })

  test("asks for a link, sends the file to it without cookies, then has it recorded", async () => {
    const seen = answer(() => new Response(null, { status: 200 }))
    expect(await uploadFile("payout_proof", pdf)).toBe("f1")
    expect(seen.map((s) => s.url)).toEqual(["/api/v1/admin/uploads", "https://store.example/tmp/1", "/api/v1/admin/uploads/complete"])
    expect(JSON.parse(seen[0]!.init.body as string)).toEqual({ purpose: "payout_proof", type: "application/pdf", size: pdf.size })
    expect(seen[1]!.init).toEqual({ method: "PUT", headers: { "content-type": "application/pdf" }, body: pdf })
    expect(JSON.parse(seen[2]!.init.body as string)).toEqual({ token: "t1" })
  })
  test("a refusal by storage is not recorded", async () => {
    const seen = answer(() => new Response(null, { status: 403 }))
    await expect(uploadFile("payout_proof", pdf)).rejects.toThrow("refused")
    expect(seen).toHaveLength(2)
  })
  test("storage that cannot be reached is said plainly", async () => {
    answer(() => {
      throw new TypeError("blocked")
    })
    await expect(uploadFile("payout_proof", pdf)).rejects.toThrow("could not be sent")
  })
  test("the same file is sent once, another file again, and a failure is tried again", async () => {
    let calls = 0
    const upload = rememberingUploader("content", async () => {
      calls++
      if (calls === 1) throw new Error("no")
      return `id${calls}`
    })
    const other = new File(["x"], "b.pdf", { type: "application/pdf" })
    await expect(upload(pdf)).rejects.toThrow("no")
    expect([await upload(pdf), await upload(pdf), await upload(other)]).toEqual(["id2", "id2", "id3"])
  })
})
