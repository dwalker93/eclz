/** Every query key of the intakes feature, from one root. */
export const intakeKeys = {
  all: ["intakes"] as const,
  list: () => [...intakeKeys.all, "list"] as const,
}
