/** Every query key of the courses feature, from one root. */
export const courseKeys = {
  all: ["courses"] as const,
  list: () => [...courseKeys.all, "list"] as const,
}
