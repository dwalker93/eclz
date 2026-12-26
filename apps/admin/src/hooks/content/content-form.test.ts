import { describe, expect, test } from "bun:test"

import {
  accessChoices,
  createContentBody,
  editForm,
  newContentForm,
  updateContentBody,
  validateContent,
} from "./content-form"
import type { ContentDetail } from "./types"

const form = {
  ...newContentForm,
  lecturerId: "l1",
  title: " Waves ",
  link: " https://youtu.be/a ",
}

const item: ContentDetail = {
  id: "c1",
  title: "Waves",
  kind: "recording",
  accessType: "paid",
  status: "draft",
  price: "500.00",
  lecturerId: "l1",
  lecturerName: "Mr Silva",
  branches: [{ id: "b1", name: "Colombo" }],
  description: null,
  externalUrl: "https://youtu.be/a",
  fileType: null,
  fileSize: null,
  canManage: true,
  placements: [],
}

describe("what can be chosen", () => {
  test("a book is sold, and nothing is sold with the store off", () => {
    expect(accessChoices("recording", true)).toEqual(["course", "free_registered", "paid"])
    expect(accessChoices("recording", false)).toEqual(["course", "free_registered"])
    expect(accessChoices("physical_book", true)).toEqual(["paid"])
    expect(accessChoices("physical_book", false)).toEqual([])
  })
})

describe("validation", () => {
  test("a complete recording passes", () => {
    expect(validateContent(form, "create")).toEqual({})
  })
  test("title, description, lecturer and link", () => {
    const bad = { ...form, title: " ", lecturerId: "", link: "", description: "x".repeat(2001) }
    expect(Object.keys(validateContent(bad, "create")).sort()).toEqual(["description", "lecturerId", "link", "title"])
    expect(validateContent({ ...form, title: "x".repeat(201) }, "create").title).toBeDefined()
    expect(validateContent({ ...form, link: "ftp://a" }, "create").link).toBeDefined()
    expect(validateContent({ ...form, link: "not a url" }, "create").link).toBeDefined()
    expect(validateContent({ ...form, link: `https://a.b/${"x".repeat(500)}` }, "create").link).toBeDefined()
    expect(validateContent({ ...form, kind: "physical_book", accessType: "paid", price: "5", branchIds: ["b"], link: "" }, "create")).toEqual({})
  })
  test("a paid item needs an amount above zero", () => {
    for (const price of ["", "0", "abc", "1.234"])
      expect(validateContent({ ...form, accessType: "paid", price, branchIds: ["b"] }, "create").price).toBeDefined()
    expect(validateContent({ ...form, accessType: "paid", price: "250.50", branchIds: ["b"] }, "create")).toEqual({})
  })
  test("when a branch is needed", () => {
    expect(validateContent({ ...form, accessType: "free_registered" }, "create").branchIds).toBeDefined()
    expect(validateContent(form, "create", true).branchIds).toBeDefined()
    expect(validateContent({ ...form, accessType: "free_registered" }, "edit")).toEqual({})
  })
})

describe("what is sent", () => {
  test("creating sends only what the kind and access use", () => {
    expect(createContentBody({ ...form, price: "9" })).toEqual({
      lecturerId: "l1",
      kind: "recording",
      title: "Waves",
      accessType: "course",
      branchIds: [],
      externalUrl: "https://youtu.be/a",
    })
    expect(
      createContentBody({ ...form, kind: "physical_book", accessType: "paid", price: " 9 ", description: " d ", branchIds: ["b"] })
    ).toEqual({ lecturerId: "l1", kind: "physical_book", title: "Waves", accessType: "paid", branchIds: ["b"], description: "d", price: "9" })
  })
  test("editing sends only changes", () => {
    expect(updateContentBody(editForm(item), item)).toEqual({})
    expect(updateContentBody({ ...editForm(item), price: "500" }, item)).toEqual({})
    expect(
      updateContentBody({ ...editForm(item), title: "Light", description: "d", link: "https://b.c", price: "600" }, item)
    ).toEqual({ title: "Light", description: "d", externalUrl: "https://b.c", price: "600" })
    const described = { ...item, description: "old" }
    expect(updateContentBody({ ...editForm(described), description: " " }, described)).toEqual({ description: null })
    const spaced = { ...item, description: "  kept as stored \n" }
    expect(updateContentBody(editForm(spaced), spaced)).toEqual({})
    expect(updateContentBody({ ...editForm(spaced), description: " new " }, spaced)).toEqual({ description: "new" })
    // Only the spaces at the ends of already tidy text were touched.
    expect(updateContentBody({ ...editForm(described), description: "old " }, described)).toEqual({})
  })
})

describe("a file item", () => {
  const pdf = new File(["%PDF-"], "a.pdf", { type: "application/pdf" })
  const chosen = { ...form, kind: "file" as const, link: "" }

  test("needs a file of an allowed type when it is made", () => {
    expect(validateContent(chosen, "create").file).toBe("Choose the file.")
    expect(validateContent({ ...chosen, file: new File(["x"], "a.exe", { type: "application/x-msdownload" }) }, "create").file).toContain("type")
    expect(validateContent({ ...chosen, file: pdf }, "create")).toEqual({})
    expect(validateContent(chosen, "edit").file).toBeUndefined()
  })
  test("is made with the uploaded file's id and no link", () => {
    const body = createContentBody({ ...chosen, link: "https://left.over", file: pdf }, "f1")
    expect(body.fileId).toBe("f1")
    expect(body.externalUrl).toBeUndefined()
    expect(createContentBody(form, "f1").fileId).toBeUndefined()
  })
})
