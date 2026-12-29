import { describe, expect, spyOn, test } from "bun:test"
import { firstCodeSms } from "../src"

const keys = { TEXT_LK_API_TOKEN: "t0ken", TEXT_LK_SENDER_ID: "ECLZ" }

describe("who sends the first sign-in code", () => {
  test("nobody without both settings, so first sign-in is off", () => {
    for (const env of [{}, { NODE_ENV: "production" }, { TEXT_LK_API_TOKEN: "t" }, { TEXT_LK_SENDER_ID: "s", NODE_ENV: "production" }, { NODE_ENV: "test" }]) {
      expect(firstCodeSms(env)).toBeUndefined()
    }
  })

  test("in development without them the message is printed and nothing is sent", async () => {
    const log = spyOn(console, "log").mockImplementation(() => {})
    try {
      await firstCodeSms({ NODE_ENV: "development" })!({ to: "94771234567", body: "code 123456" })
      expect(log.mock.calls.flat().join(" ")).toContain("123456")
    } finally {
      log.mockRestore()
    }
  })

  test("an address that would carry the token and codes unencrypted stops the app at startup", () => {
    for (const url of ["http://sms.example/send", "http://localhost.example/send", "http://127.0.0.2/send", "ftp://localhost/send", "not an address"]) {
      expect(() => firstCodeSms({ ...keys, TEXT_LK_URL: url })).toThrow("TEXT_LK_URL")
    }
    for (const url of ["https://sms.example/send", "http://localhost:3903/send", "http://127.0.0.1:1/send", "http://[::1]:1/send"]) {
      expect(firstCodeSms({ ...keys, TEXT_LK_URL: url })).toBeDefined()
    }
  })

  test("with them it goes to text.lk, or to the stand-in address when one is set", async () => {
    const seen: string[] = []
    const server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        seen.push(`${req.headers.get("authorization")} ${await req.text()}`)
        return Response.json({ status: "success" })
      },
    })
    try {
      await firstCodeSms({ ...keys, NODE_ENV: "production", TEXT_LK_URL: `http://localhost:${server.port}/send` })!({ to: "94771234567", body: "hello" })
    } finally {
      await server.stop(true)
    }
    expect(seen).toHaveLength(1)
    expect(seen[0]).toContain("Bearer t0ken")
    expect(JSON.parse(seen[0]!.slice(seen[0]!.indexOf("{")))).toEqual({ recipient: "94771234567", sender_id: "ECLZ", type: "plain", message: "hello" })
  })
})
