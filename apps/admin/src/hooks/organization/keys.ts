/** Every query key of the organization feature, from one root. */
export const organizationKeys = {
  all: ["organization"] as const,
  settings: () => [...organizationKeys.all, "settings"] as const,
}
