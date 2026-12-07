/** Every query key of the fee structures feature, from one root. */
export const feeStructureKeys = {
  all: ["fee-structures"] as const,
  list: () => [...feeStructureKeys.all, "list"] as const,
}
