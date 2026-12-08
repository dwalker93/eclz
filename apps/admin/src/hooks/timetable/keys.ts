/** Every query key of the timetable feature, from one root. */
export const timetableKeys = {
  all: ["timetable"] as const,
  slots: () => [...timetableKeys.all, "slots"] as const,
  sessions: (scope: "upcoming" | "past") =>
    [...timetableKeys.all, "sessions", scope] as const,
}
