import type { GuardiansParams } from "./types"

/** Every query key of the Guardians screen, from one root. */
export const guardiansKeys = {
  all: ["guardians"] as const,
  list: (params: GuardiansParams) => [...guardiansKeys.all, "list", params] as const,
  detail: (id: string) => [...guardiansKeys.all, "detail", id] as const,
}
