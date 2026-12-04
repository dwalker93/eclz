/** Every query key of the subjects feature, from one root. */
export const subjectKeys = {
  all: ["subjects"] as const,
  list: () => [...subjectKeys.all, "list"] as const,
}
