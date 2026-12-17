import { describe, expect, test } from "bun:test"

import { commissionRuleKeys } from "./keys"

const params = { page: 0, search: "", tab: "active", lecturerId: "all", scope: "all", calcType: "all" } as const

describe("commission rule query keys", () => {
  test("the list and the cards carry the organization's day, so a new day reads again", () => {
    expect(commissionRuleKeys.list(params, "2027-03-10")).not.toEqual(commissionRuleKeys.list(params, "2027-03-11"))
    expect(commissionRuleKeys.list(params, null)).not.toEqual(commissionRuleKeys.list(params, "2027-03-10"))
    expect(commissionRuleKeys.summary("2027-03-10")).not.toEqual(commissionRuleKeys.summary("2027-03-11"))
  })
  test("every key sits under the root, so a mutation's invalidation reaches all of them", () => {
    const root = commissionRuleKeys.all
    expect(commissionRuleKeys.list(params, "2027-03-10").slice(0, root.length)).toEqual([...root])
    expect(commissionRuleKeys.summary(null).slice(0, root.length)).toEqual([...root])
    expect(commissionRuleKeys.list(params, null).slice(0, commissionRuleKeys.lists().length)).toEqual([...commissionRuleKeys.lists()])
  })
})
