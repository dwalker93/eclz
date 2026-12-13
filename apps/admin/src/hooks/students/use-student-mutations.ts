import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { studentKeys } from "./keys"
import type {
  GuardianLinkInput,
  RegisterStudentInput,
  StudentEdit,
} from "./types"

/** `POST /admin/students`: registers a student. The lists and the summary counts are refreshed; the answer carries the new student and how each parent was linked. */
export function useRegisterStudent() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: RegisterStudentInput) =>
      api<{
        student: { id: string; studentNo: string; fullName: string }
        guardians: { guardianId: string; created: boolean }[]
      }>("/admin/students", { method: "POST", body: input }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: studentKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: studentKeys.summary() }),
      ]),
  })
}

/**
 * Every change of one student refreshes that student's details and the lists (the name and status show there).
 * A change that can move the directory's count cards (status, date of birth, grade) also refreshes the summary.
 */
function useRefreshStudent(
  studentId: string,
  options: { counts?: boolean } = {}
) {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: studentKeys.detail(studentId),
      }),
      queryClient.invalidateQueries({ queryKey: studentKeys.lists() }),
      ...(options.counts
        ? [queryClient.invalidateQueries({ queryKey: studentKeys.summary() })]
        : []),
    ])
}

/** `PATCH /admin/students/:id`: only the changed fields. */
export function useUpdateStudent(studentId: string) {
  const refresh = useRefreshStudent(studentId, { counts: true })
  return useMutation({
    mutationFn: (edit: StudentEdit) =>
      api(`/admin/students/${studentId}`, { method: "PATCH", body: edit }),
    onSuccess: refresh,
  })
}

/** `POST /admin/students/:id/grade`: another grade from today. */
export function useSetStudentGrade(studentId: string) {
  const refresh = useRefreshStudent(studentId, { counts: true })
  return useMutation({
    mutationFn: (gradeLevelId: string) =>
      api(`/admin/students/${studentId}/grade`, {
        method: "POST",
        body: { gradeLevelId },
      }),
    onSuccess: refresh,
  })
}

/** The guardian routes of one student: link, edit, change phone, relationship or primary, unlink. */
export function useGuardianActions(studentId: string) {
  const refresh = useRefreshStudent(studentId)
  const link = useMutation({
    mutationFn: (input: GuardianLinkInput) =>
      api(`/admin/students/${studentId}/guardians`, {
        method: "POST",
        body: input,
      }),
    onSuccess: refresh,
  })
  const editGuardian = useMutation({
    mutationFn: ({
      guardianId,
      ...edit
    }: {
      guardianId: string
      fullName?: string
      address?: string | null
    }) =>
      api(`/admin/guardians/${guardianId}`, { method: "PATCH", body: edit }),
    onSuccess: refresh,
  })
  const editLink = useMutation({
    mutationFn: ({
      guardianId,
      ...edit
    }: {
      guardianId: string
      relationship?: string | null
      isPrimary?: true
    }) =>
      api(`/admin/students/${studentId}/guardians/${guardianId}`, {
        method: "PATCH",
        body: edit,
      }),
    onSuccess: refresh,
  })
  const changePhone = useMutation({
    mutationFn: ({
      guardianId,
      phone,
    }: {
      guardianId: string
      phone: string
    }) =>
      api(`/admin/guardians/${guardianId}/phone`, {
        method: "POST",
        body: { phone },
      }),
    onSuccess: refresh,
  })
  const unlink = useMutation({
    mutationFn: (guardianId: string) =>
      api(`/admin/students/${studentId}/guardians/${guardianId}`, {
        method: "DELETE",
      }),
    onSuccess: refresh,
  })
  return { link, editGuardian, editLink, changePhone, unlink }
}
