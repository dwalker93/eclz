import { describe, expect, test } from "bun:test"

import { actionFor, channelBlock, emptyFilters, hasFilters, listQuery, preview, validateTemplate, attemptNote, unknownPlaceholder } from "./notification-view"
import type { Template } from "./types"

const template: Template = { event: "installment_due", channel: "sms", subject: null, body: "x", defaultSubject: null, defaultBody: "x", custom: false, placeholders: ["amountDue"] }

describe("delivery log", () => {
  test("the query carries the filters in use and the page", () => {
    expect(listQuery({ ...emptyFilters, page: 0 })).toBe("limit=10&offset=0")
    expect(listQuery({ search: " 077 ", channel: "sms", status: "failed", event: "installment_due", page: 2 })).toBe("search=077&channel=sms&status=failed&event=installment_due&limit=10&offset=20")
    expect(hasFilters(emptyFilters)).toBe(false)
    expect(hasFilters({ ...emptyFilters, status: "sent" })).toBe(true)
  })

  test("only failed and unknown external rows can be repaired", () => {
    expect(actionFor({ status: "failed", channel: "sms" })).toBe("retry")
    expect(actionFor({ status: "unconfirmed", channel: "email" })).toBe("resolve")
    expect(actionFor({ status: "failed", channel: "in_app" })).toBeNull()
    expect(actionFor({ status: "queued", channel: "sms" })).toBeNull()
  })

  test("a channel says why it cannot be switched on", () => {
    expect(channelBlock({ channel: "sms", available: true, moduleOn: true, enabled: false })).toBeNull()
    expect(channelBlock({ channel: "sms", available: false, moduleOn: true, enabled: false })).toContain("SMS provider")
    expect(channelBlock({ channel: "email", available: false, moduleOn: true, enabled: false })).toContain("no provider")
    expect(channelBlock({ channel: "sms", available: true, moduleOn: false, enabled: false })).toContain("module")
  })
})

describe("templates", () => {
  test("validation: SMS sends no subject, other channels need one, and placeholders must be known", () => {
    expect(validateTemplate(template, "ignored {{nope}}", " Pay {{ amountDue }} ").body).toEqual({ body: "Pay {{ amountDue }}" })
    expect(validateTemplate({ ...template, channel: "email" }, " Fees ", "b").body).toEqual({ subject: "Fees", body: "b" })
    expect(validateTemplate({ ...template, channel: "email" }, " ", "b").error).toBe("Enter a subject.")
    expect(validateTemplate({ ...template, channel: "email" }, "s".repeat(201), "b").error).toContain("subject")
    expect(validateTemplate(template, "", " ").error).toBe("Enter the message.")
    expect(validateTemplate(template, "", "b".repeat(1001)).error).toContain("1,000")
    expect(validateTemplate(template, "", "{{name}}").error).toBe("{{name}} is not a placeholder of this message.")
    expect(preview("Pay {{ amountDue }}{{other}}")).toBe("Pay 4,500.00")
  })
})

describe("placeholder spellings and attempts", () => {
  test("snake_case is accepted and previewed like camelCase", () => {
    expect(unknownPlaceholder("{{ student_name }} {{studentName}}", ["studentName"])).toBeNull()
    expect(unknownPlaceholder("{{student_nam}}", ["studentName"])).toBe("student_nam")
    expect(preview("Hi {{student_name}}")).toBe("Hi Nimali Perera")
  })

  test("the sheet says why nothing is shown about an attempt", () => {
    expect(attemptNote({ attempts: 1, attemptedAt: "2026-11-16T00:00:00Z", status: "sent" })).toBeNull()
    expect(attemptNote({ attempts: 0, attemptedAt: null, status: "queued" })).toBe("No attempt has been recorded.")
    expect(attemptNote({ attempts: 0, attemptedAt: null, status: "unconfirmed" })).toBe("Not recorded for this message.")
    expect(attemptNote({ attempts: 2, attemptedAt: null, status: "sending" })).toBe("No send has started yet.")
    expect(attemptNote({ attempts: 2, attemptedAt: null, status: "failed" })).toContain("latest attempt")
  })
})
