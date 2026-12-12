"use client"

import { useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { CalendarDaysIcon } from "lucide-react"

import {
  Field,
  SelectField,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { OrganizationDayGate } from "@/components/organization/organization-day-gate"
import { useDaySubmitBlocked } from "@/hooks/organization/use-organization-day"
import { useGradeLevels } from "@/hooks/grade-levels/use-grade-levels"
import type { StudentDetail } from "@/hooks/students/types"
import { useSetStudentGrade } from "@/hooks/students/use-student-mutations"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate } from "@/lib/students-data"
import { SectionTitle } from "@/components/students/section-title"

const REASONS = {
  admission: "Admission",
  promotion: "Promotion",
  correction: "Change",
} as const

/** The current grade, its history, and a change that takes effect today. */
export function StudentGradeSection(props: {
  studentId: string
  levels: StudentDetail["levels"]
}) {
  return (
    <OrganizationDayGate>
      {(today) => <GradeSection {...props} today={today} />}
    </OrganizationDayGate>
  )
}

function GradeSection({
  studentId,
  levels,
  today,
}: {
  studentId: string
  levels: StudentDetail["levels"]
  /** The organization's day: which grade is in force and which row only starts later. */
  today: string
}) {
  const grades = useGradeLevels()
  const setGrade = useSetStudentGrade(studentId)
  const dayBlocked = useDaySubmitBlocked()
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState("")
  const [error, setError] = useState<string | null>(null)
  // The grade in force today; a row that starts later is only scheduled.
  const current = levels.find(
    (l) => l.fromDate <= today && (l.toDate === null || today < l.toDate)
  )

  async function save() {
    if (!choice) return setError("Choose the new grade.")
    setError(null)
    try {
      await setGrade.mutateAsync(choice)
      setOpen(false)
      setChoice("")
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not change the grade. Try again."
      )
    }
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <SectionTitle
          icon={<CalendarDaysIcon aria-hidden="true" />}
          title="Grade"
        />
        {!open ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setOpen(true)}
          >
            {current ? "Change grade" : "Set grade"}
          </Button>
        ) : null}
      </div>
      <p>
        {current ? (
          <>
            {current.gradeName}{" "}
            <span className="text-muted-foreground">
              since {formatDisplayDate(current.fromDate)}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">No grade yet.</span>
        )}
      </p>
      {open ? (
        <div className="flex flex-col gap-3 rounded-lg border p-3">
          <Field
            id="sg-grade"
            label="New grade"
            required
            hint="Starts today and ends the current grade today. It changes which grade future invoices use and which courses the student may join. Existing enrolments keep their rates unless a billing grade is pinned."
          >
            <SelectField
              id="sg-grade"
              value={choice}
              placeholder="Choose a grade"
              disabled={setGrade.isPending || grades.isPending}
              options={(grades.data ?? [])
                .filter((g) => g.id !== current?.gradeLevelId)
                .map((g) => ({ value: g.id, label: g.name }))}
              onChange={setChoice}
            />
          </Field>
          <ServerError message={error} />
          <div className="flex gap-2">
            <Button
              type="button"
              disabled={setGrade.isPending || dayBlocked}
              onClick={() => void save()}
            >
              {setGrade.isPending ? "Saving…" : "Save"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={setGrade.isPending}
              onClick={() => {
                setOpen(false)
                setError(null)
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {levels.length > 1 ? (
        <ul className="flex flex-col gap-1 text-muted-foreground">
          {[...levels].reverse().map((l) => (
            <li key={l.id}>
              {l.gradeName} · {formatDisplayDate(l.fromDate)} –{" "}
              {l.toDate
                ? formatDisplayDate(l.toDate)
                : l.fromDate > today
                  ? "scheduled"
                  : "now"}{" "}
              · {REASONS[l.reason]}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
