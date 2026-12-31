import { describe, expect, test } from "bun:test"

import { initialsOf, labelled } from "./profile"

describe("profile wording", () => {
  test("initials come from the first and last names", () => {
    expect(initialsOf("Amaya Silva")).toBe("AS")
    expect(initialsOf("  nimal  kumara perera ")).toBe("NP")
    expect(initialsOf("Amaya")).toBe("A")
    expect(initialsOf("")).toBe("")
  })

  test("stored words are shown as labels", () => {
    expect(labelled("female")).toBe("Female")
    expect(labelled("on_hold")).toBe("On hold")
    expect(labelled(null)).toBeNull()
  })
})
