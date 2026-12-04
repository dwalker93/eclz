/** One branch of `GET /admin/branches` (dates arrive as ISO strings). */
export type BranchRow = {
  id: string
  name: string
  address: string | null
  phone: string | null
  isDefault: boolean
  isActive: boolean
  createdAt: string
  studentCount: number
  courseCount: number
  bankAccountCount: number
}

/** What the form sends. A blank address or phone clears it. */
export type BranchInput = { name: string; address: string | null; phone: string | null }
