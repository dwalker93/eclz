/** Every query key of the lecturers feature, from one root. */
export const lecturerKeys = {
  all: ["lecturers"] as const,
  list: () => [...lecturerKeys.all, "list"] as const,
}
