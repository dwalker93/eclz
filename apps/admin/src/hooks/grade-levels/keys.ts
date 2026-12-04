/** Every query key of the grade-levels feature, from one root. */
export const gradeLevelKeys = {
  all: ["grade-levels"] as const,
  list: () => [...gradeLevelKeys.all, "list"] as const,
}
