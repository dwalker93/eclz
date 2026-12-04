/** Every query key of the branches feature, from one root, so a query and the code that invalidates it cannot drift apart. */
export const branchKeys = {
  all: ["branches"] as const,
  list: () => [...branchKeys.all, "list"] as const,
}
