/** Every query key of the terms feature, from one root. */
export const termKeys = {
  all: ["terms"] as const,
  list: () => [...termKeys.all, "list"] as const,
}
