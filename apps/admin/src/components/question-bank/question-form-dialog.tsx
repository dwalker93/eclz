"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Textarea } from "@workspace/ui/components/textarea"
import { ArrowDownIcon, ArrowUpIcon, CircleHelpIcon, PlusIcon, TriangleAlertIcon, XIcon } from "lucide-react"

import { FileField } from "@/components/files/file-field"
import { StoredImage } from "@/components/files/stored-image"
import { Field, SelectField, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import {
  BODY_MAX,
  EXPLANATION_MAX,
  MAX_OPTIONS,
  MIN_OPTIONS,
  OPTION_MAX,
  addOption,
  draftChanged,
  draftFromDetail,
  emptyQuestionDraft,
  moveOption,
  removeOption,
  setCorrect,
  setOptionBody,
  validateQuestion,
} from "@/hooks/question-bank/bank-form"
import type { QuestionDraft, QuestionErrors } from "@/hooks/question-bank/bank-form"
import type { BankDetail } from "@/hooks/question-bank/types"
import { useCreateQuestion, useUpdateQuestion } from "@/hooks/question-bank/use-bank-mutations"
import { useLecturers } from "@/hooks/lecturers/use-lecturers"
import { ApiError } from "@/lib/api-client"
import { rememberingUploader } from "@/lib/upload"

/** Adds a question to a lecturer's bank, or (with `detail`) replaces an existing one's text, options, marks and explanation. */
export function QuestionFormDialog({
  detail,
  open,
  onOpenChange,
  onDone,
}: {
  /** The question to edit; null creates a new one. */
  detail: BankDetail | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: (message: string) => void
}) {
  const [saving, setSaving] = useState(false)
  const editing = detail !== null
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CircleHelpIcon className="size-4" aria-hidden="true" />
            {editing ? "Edit question" : "Add question"}
          </DialogTitle>
          <DialogDescription>A multiple-choice question with one right answer. Exams pick it from the lecturer&apos;s bank.</DialogDescription>
        </DialogHeader>
        {open ? (
          <QuestionForm
            // A different question starts a fresh form.
            key={detail?.question.id ?? "new"}
            detail={detail}
            onSaving={setSaving}
            onCancel={() => onOpenChange(false)}
            onDone={(message) => {
              onOpenChange(false)
              onDone(message)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function QuestionForm({ detail, onSaving, onCancel, onDone }: { detail: BankDetail | null; onSaving: (saving: boolean) => void; onCancel: () => void; onDone: (message: string) => void }) {
  const create = useCreateQuestion()
  const update = useUpdateQuestion()
  const lecturers = useLecturers()
  const [upload] = useState(() => rememberingUploader("question_image"))
  // Covers the upload, which happens before either request below starts.
  const [sending, setSending] = useState(false)
  const [start] = useState<QuestionDraft>(() => (detail ? draftFromDetail(detail) : emptyQuestionDraft()))
  const [draft, setDraft] = useState<QuestionDraft>(start)
  const [errors, setErrors] = useState<QuestionErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const editing = detail !== null
  const saving = sending || create.isPending || update.isPending
  const changed = !editing || draftChanged(start, draft)
  const inDrafts = detail ? detail.exams.filter((e) => e.status === "draft").length : 0
  const frozen = detail ? detail.exams.filter((e) => e.status !== "draft").length : 0

  const lecturerOptions = [{ value: "", label: "Choose a lecturer" }, ...(lecturers.data?.lecturers ?? []).map((l) => ({ value: l.id, label: l.fullName }))]

  function change(patch: Partial<QuestionDraft>, clear: (keyof QuestionErrors)[] = []) {
    setDraft((d) => ({ ...d, ...patch }))
    setErrors((e) => {
      const next = { ...e }
      for (const key of clear) delete next[key]
      return next
    })
    setServerError(null)
  }

  function changeOptions(options: QuestionDraft["options"]) {
    change({ options }, ["options", "optionBodies"])
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const checked = validateQuestion(draft, !editing)
    if (checked.errors) {
      setErrors(checked.errors)
      return
    }
    setErrors({})
    setServerError(null)
    onSaving(true)
    const fail = (e: unknown) => setServerError(e instanceof ApiError ? e.message : "Could not save the question.")
    const input = { ...checked.body }
    if (draft.image) {
      setSending(true)
      try {
        input.imageFileId = await upload(draft.image)
      } catch (e) {
        fail(e)
        onSaving(false)
        return
      } finally {
        setSending(false)
      }
    }
    if (detail) {
      update.mutate(
        { id: detail.question.id, input },
        {
          onSuccess: () => onDone("Question saved. Draft exams that hold it show the new text; published exams keep their frozen copy."),
          onError: fail,
          onSettled: () => onSaving(false),
        }
      )
    } else {
      create.mutate(input, {
        onSuccess: () => onDone("Question added to the bank."),
        onError: fail,
        onSettled: () => onSaving(false),
      })
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {editing ? (
        <p className="text-sm text-muted-foreground">
          Lecturer: <span className="font-medium text-foreground">{detail.question.lecturerName}</span>. The owner cannot be changed.
        </p>
      ) : (
        <Field id="question-lecturer" label="Lecturer" required error={errors.lecturerId}>
          <SelectField id="question-lecturer" value={draft.lecturerId} options={lecturerOptions} disabled={saving} invalid={Boolean(errors.lecturerId)} onChange={(v) => change({ lecturerId: v }, ["lecturerId"])} />
          {lecturers.isError ? <p role="alert" className="text-xs text-destructive">Could not load the lecturers.</p> : null}
        </Field>
      )}

      {editing && (inDrafts > 0 || frozen > 0) ? (
        <div role="note" className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {inDrafts > 0 ? `${inDrafts} draft ${inDrafts === 1 ? "exam holds" : "exams hold"} this question and will show the change. ` : ""}
            {frozen > 0 ? `${frozen} published or closed ${frozen === 1 ? "exam keeps" : "exams keep"} the copy frozen at publishing.` : ""}
          </span>
        </div>
      ) : null}

      <Field id="question-body" label="Question" required error={errors.body}>
        <Textarea
          id="question-body"
          value={draft.body}
          onChange={(e) => change({ body: e.target.value }, ["body"])}
          disabled={saving}
          rows={3}
          maxLength={BODY_MAX + 100}
          aria-invalid={errors.body ? true : undefined}
          aria-describedby={errors.body ? "question-body-error" : undefined}
        />
      </Field>

      {detail?.question.imageFileId ? (
        <StoredImage path={`/admin/questions/${detail.question.id}/image`} alt="Image of this question" />
      ) : (
        <FileField id="question-image" label="Image (optional)" purpose="question_image" disabled={saving} error={errors.image} onChange={(image) => change({ image }, ["image"])} />
      )}

      <fieldset className="flex flex-col gap-2" aria-describedby={errors.options ? "question-options-error" : undefined}>
        <legend className="mb-1 text-sm font-medium">
          Options <span className="text-destructive" aria-hidden="true">*</span>
          <span className="ml-1 text-xs font-normal text-muted-foreground">Mark the right answer.</span>
        </legend>
        {draft.options.map((o, i) => {
          const letter = String.fromCharCode(65 + i)
          const bodyError = errors.optionBodies?.[i]
          return (
            <div key={i} className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <input
                  type="radio"
                  name="question-correct"
                  checked={o.isCorrect}
                  onChange={() => changeOptions(setCorrect(draft.options, i))}
                  disabled={saving}
                  aria-label={`Option ${letter} is the right answer`}
                  className="size-4 shrink-0 accent-primary"
                />
                <span className="w-5 shrink-0 text-xs text-muted-foreground" aria-hidden="true">{letter}.</span>
                <Input
                  value={o.body}
                  onChange={(e) => changeOptions(setOptionBody(draft.options, i, e.target.value))}
                  disabled={saving}
                  maxLength={OPTION_MAX + 50}
                  aria-label={`Option ${letter}`}
                  aria-invalid={bodyError ? true : undefined}
                  className="flex-1"
                />
                <Button type="button" variant="ghost" size="icon-xs" onClick={() => changeOptions(moveOption(draft.options, i, -1))} disabled={saving || i === 0} aria-label={`Move option ${letter} up`}>
                  <ArrowUpIcon />
                </Button>
                <Button type="button" variant="ghost" size="icon-xs" onClick={() => changeOptions(moveOption(draft.options, i, 1))} disabled={saving || i === draft.options.length - 1} aria-label={`Move option ${letter} down`}>
                  <ArrowDownIcon />
                </Button>
                <Button type="button" variant="ghost" size="icon-xs" onClick={() => changeOptions(removeOption(draft.options, i))} disabled={saving || draft.options.length <= MIN_OPTIONS} aria-label={`Remove option ${letter}`}>
                  <XIcon />
                </Button>
              </div>
              {bodyError ? <p role="alert" className="pl-14 text-xs text-destructive">{bodyError}</p> : null}
            </div>
          )
        })}
        {errors.options ? <p id="question-options-error" role="alert" className="text-xs text-destructive">{errors.options}</p> : null}
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => changeOptions(addOption(draft.options))} disabled={saving || draft.options.length >= MAX_OPTIONS}>
            <PlusIcon data-icon="inline-start" />
            Add option
          </Button>
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field id="question-marks" label="Marks" required error={errors.defaultMarks} hint="What it is worth when an exam does not set its own.">
          <Input
            id="question-marks"
            inputMode="decimal"
            value={draft.defaultMarks}
            onChange={(e) => change({ defaultMarks: e.target.value }, ["defaultMarks"])}
            disabled={saving}
            aria-invalid={errors.defaultMarks ? true : undefined}
            aria-describedby={errors.defaultMarks ? "question-marks-error" : undefined}
          />
        </Field>
        <div className="sm:col-span-2">
          <Field id="question-explanation" label="Explanation" optional error={errors.explanation} hint="Shown to students with their result, if the exam shows results.">
            <Textarea
              id="question-explanation"
              value={draft.explanation}
              onChange={(e) => change({ explanation: e.target.value }, ["explanation"])}
              disabled={saving}
              rows={2}
              maxLength={EXPLANATION_MAX + 100}
              aria-invalid={errors.explanation ? true : undefined}
              aria-describedby={errors.explanation ? "question-explanation-error" : undefined}
            />
          </Field>
        </div>
      </div>

      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" disabled={saving || !changed}>{saving ? "Saving…" : editing ? "Save question" : "Add question"}</Button>
      </DialogFooter>
    </form>
  )
}
