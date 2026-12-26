export type PaymentMethodRow = {
  id: string
  type: "cash" | "bank_transfer"
  label: string
  isActive: boolean
  /** Null when the person does not manage the methods. */
  paymentCount: number | null
}

export type BankAccountRow = {
  id: string
  branchId: string
  branchName: string
  bankName: string
  bankBranchName: string | null
  accountName: string
  accountEnd: string
  isActive: boolean
  used: boolean
}

export type PaymentSettings = {
  canManageMethods: boolean
  methods: PaymentMethodRow[]
  accounts: BankAccountRow[]
  branches: { id: string; name: string }[]
}
