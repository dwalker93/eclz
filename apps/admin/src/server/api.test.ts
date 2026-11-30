import { describe, expect, test } from "bun:test"

import { API_BASE_PATH, createAppApi, stripBasePath } from "@/server/api"

const good = {
  DATABASE_URL: "postgres://nobody:pw@127.0.0.1:1/none", // never connected to: these tests make no query
  AUTH_SECRET: "a".repeat(32),
  RECEIPT_SECRET: "b".repeat(32),
  APP_ORIGIN: "https://admin.example.test",
}

describe("createAppApi", () => {
  test("missing or short settings are named, and their values never appear", () => {
    expect(() => createAppApi({})).toThrow(/AUTH_SECRET.*RECEIPT_SECRET.*DATABASE_URL/)
    expect(() => createAppApi({ ...good, NODE_ENV: "production", APP_ORIGIN: undefined })).toThrow(/APP_ORIGIN/)
    let message = ""
    try {
      createAppApi({ ...good, AUTH_SECRET: "short-secret-value" })
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toContain("AUTH_SECRET")
    expect(message).not.toContain("short-secret-value")
    expect(message).not.toContain("nobody:pw")
  })

  test("without APP_ORIGIN, development trusts the local admin address only", async () => {
    const api = createAppApi({ ...good, APP_ORIGIN: undefined })
    const post = (origin: string) => api.request("/auth/sign-out", { method: "POST", headers: { origin } })
    expect((await post("http://localhost:3001")).status).toBe(200)
    expect((await post("http://evil.example")).status).toBe(403)
  })

  test("the health route answers through the prefix stripper", async () => {
    const api = createAppApi(good)
    const res = await api.fetch(stripBasePath(new Request(`https://admin.example.test${API_BASE_PATH}/health`)))
    expect(await res.json()).toEqual({ ok: true })
  })
})

describe("stripBasePath", () => {
  test("removes the prefix, keeps query, method, headers and the body", async () => {
    const original = new Request(`https://x.test${API_BASE_PATH}/admin/students?q=a&limit=5`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://x.test" },
      body: JSON.stringify({ hello: "world" }),
    })
    const out = stripBasePath(original)
    expect(new URL(out.url).pathname + new URL(out.url).search).toBe("/admin/students?q=a&limit=5")
    expect(out.method).toBe("POST")
    expect(out.headers.get("origin")).toBe("https://x.test")
    expect(await out.json()).toEqual({ hello: "world" })
  })

  test("the bare prefix becomes /, a path that only starts with the same letters is left alone", () => {
    expect(new URL(stripBasePath(new Request(`https://x.test${API_BASE_PATH}`)).url).pathname).toBe("/")
    expect(new URL(stripBasePath(new Request(`https://x.test${API_BASE_PATH}x/health`)).url).pathname).toBe(`${API_BASE_PATH}x/health`)
  })
})

describe("safeNext", () => {
  test("keeps paths on this site and drops everything else", async () => {
    const { safeNext } = await import("@/lib/safe-next")
    expect(safeNext("/students?q=a")).toBe("/students?q=a")
    for (const bad of [null, "", "students", "//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)"]) expect(safeNext(bad)).toBe("/")
    // A tab or line break inside the path (also what an encoded %09 becomes once decoded): browsers drop them, which would turn "/<tab>/evil.example" into "//evil.example".
    for (const bad of ["/\t/evil.example", decodeURIComponent("/%09/evil.example"), "/\n/evil.example", "/\r/evil.example", "/a\tb", "/\u0000x", "/\u007f"]) expect(safeNext(bad)).toBe("/")
    expect(safeNext("/students?q=a b&page=2#top")).toBe("/students?q=a b&page=2#top")
  })
})
