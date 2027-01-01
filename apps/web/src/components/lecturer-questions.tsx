"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Textarea } from "@workspace/ui/components/textarea"

import { LoadState } from "@/components/billing/billing-screen"
import { LecturerPage } from "@/components/school/portal-page"
import { Empty } from "@/components/school/shared"
import { api, ApiError } from "@/lib/api-client"
import { marksText } from "@/lib/exams"
import { IMAGE_HINT, IMAGE_TYPES, imageProblem, positiveMarks, uploadImage, type Bank, type BankQuestion } from "@/lib/teaching-exams"
import { useLoad } from "@/lib/use-load"

const said = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.")
const PAGE = 20

export function LecturerQuestions() {
  return (
    <LecturerPage title="Question Bank" description="Your multiple-choice questions for online exams.">
      <Questions />
    </LecturerPage>
  )
}

function Questions() {
  const [q, setQ] = useState("")
  const [offset, setOffset] = useState(0)
  const { data, error, reload } = useLoad<Bank>(`/lecturer/questions?limit=${PAGE}&offset=${offset}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`)
  // The page stays up while it is read again, so typing in the search box is not interrupted.
  const [seen, setSeen] = useState<Bank>()
  if (data && data !== seen) setSeen(data)
  const bank = data ?? seen
  // The id of the question being changed, or "new".
  const [editing, setEditing] = useState<string | null>(null)
  if (!bank) return <LoadState error={error} onRetry={reload} />

  return (
    <div className="flex flex-col gap-4">
      {data === undefined && error ? <LoadState error={error} onRetry={reload} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Input
          className="max-w-xs"
          aria-label="Search questions"
          placeholder="Search questions"
          maxLength={100}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setOffset(0)
          }}
        />
        <Button onClick={() => setEditing("new")}>New question</Button>
      </div>
      {bank.questions.length === 0 ? <Empty text={q.trim() ? "No question matches." : "You have not written any questions yet."} /> : null}
      <ul className="flex flex-col gap-3">
        {bank.questions.map((row) => (
          <li key={row.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-4" aria-label={row.body}>
            <div className="min-w-0">
              <p className="font-medium break-words">{row.body}</p>
              <p className="text-sm text-muted-foreground">
                {[`${row.optionCount} options`, `${marksText(row.defaultMarks)} marks`, row.imageFileId ? "With picture" : null, row.usedInExams ? `In ${row.usedInExams} exam${row.usedInExams === 1 ? "" : "s"}` : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => setEditing(row.id)} aria-label={`Edit ${row.body}`}>
              Edit
            </Button>
          </li>
        ))}
      </ul>
      {bank.total > PAGE ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
            Previous
          </Button>
          <span>
            {offset + 1}–{offset + bank.questions.length} of {bank.total}
          </span>
          <Button size="sm" variant="outline" disabled={offset + PAGE >= bank.total} onClick={() => setOffset(offset + PAGE)}>
            Next
          </Button>
        </div>
      ) : null}
      {editing ? (
        <Editor
          id={editing === "new" ? null : editing}
          uploadsOn={bank.uploadsOn}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            reload()
          }}
        />
      ) : null}
    </div>
  )
}

function Editor({ id, uploadsOn, onClose, onSaved }: { id: string | null; uploadsOn: boolean; onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog open onOpenChange={(next) => (!next && !saving ? onClose() : undefined)}>
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{id ? "Edit question" : "New question"}</DialogTitle>
          <DialogDescription>{id ? "Exams already published keep the question as it was." : "Mark the one right answer."}</DialogDescription>
        </DialogHeader>
        {id ? (
          <Existing id={id} uploadsOn={uploadsOn} saving={saving} setSaving={setSaving} onClose={onClose} onSaved={onSaved} />
        ) : (
          <Form uploadsOn={uploadsOn} saving={saving} setSaving={setSaving} onClose={onClose} onSaved={onSaved} />
        )}
      </DialogContent>
    </Dialog>
  )
}

type FormProps = { uploadsOn: boolean; saving: boolean; setSaving: (v: boolean) => void; onClose: () => void; onSaved: () => void }

function Existing({ id, ...props }: FormProps & { id: string }) {
  const { data, error, reload } = useLoad<BankQuestion>(`/lecturer/questions/${id}`)
  if (!data) return <LoadState error={error} onRetry={reload} />
  return <Form {...props} had={data.question} />
}

function Form({ had, uploadsOn, saving, setSaving, onClose, onSaved }: FormProps & { had?: BankQuestion["question"] }) {
  const [body, setBody] = useState(had?.body ?? "")
  const [options, setOptions] = useState(() => (had ? had.options.map((o, i) => ({ key: i, body: o.body })) : [0, 1].map((key) => ({ key, body: "" }))))
  const [right, setRight] = useState<number | null>(() => (had ? had.options.findIndex((o) => o.isCorrect) : null))
  const [marks, setMarks] = useState(had ? marksText(had.defaultMarks) : "1")
  const [explanation, setExplanation] = useState(had?.explanation ?? "")
  const [image, setImage] = useState<string | null>(had?.imageFileId ?? null)
  const [file, setFile] = useState<File | null>(null)
  const [sent, setSent] = useState<{ file: File; id: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  async function save(e: FormEvent) {
    e.preventDefault()
    const found = !body.trim()
      ? "Enter the question."
      : options.some((o) => !o.body.trim())
        ? "Every option needs text."
        : right === null || !options.some((o) => o.key === right)
          ? "Choose the right answer."
          : !positiveMarks(marks)
            ? "Marks must be above zero, with at most two decimals."
            : file
              ? (imageProblem(file) ?? null)
              : null
    setProblem(found)
    if (found) return
    setSaving(true)
    try {
      let imageFileId = image
      if (file) {
        // Kept so that pressing Save again after a failure does not send the same picture twice.
        imageFileId = sent?.file === file ? sent.id : await uploadImage(file)
        setSent({ file, id: imageFileId })
      }
      await api(had ? `/lecturer/questions/${had.id}` : "/lecturer/questions", {
        method: had ? "PUT" : "POST",
        body: {
          body: body.trim(),
          options: options.map((o) => ({ body: o.body.trim(), isCorrect: o.key === right })),
          defaultMarks: marks.trim(),
          ...(explanation.trim() ? { explanation: explanation.trim() } : {}),
          ...(imageFileId ? { imageFileId } : {}),
        },
      })
      setSaving(false)
      onSaved()
    } catch (err) {
      setProblem(said(err))
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Label htmlFor="question-body">Question</Label>
        <Textarea id="question-body" maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Options</legend>
        {options.map((o, i) => (
          <div key={o.key} className="flex items-center gap-2">
            <input type="radio" name="right" checked={right === o.key} onChange={() => setRight(o.key)} aria-label={`Option ${i + 1} is right`} />
            <Input aria-label={`Option ${i + 1}`} maxLength={500} value={o.body} onChange={(e) => setOptions(options.map((x) => (x.key === o.key ? { ...x, body: e.target.value } : x)))} />
            {options.length > 2 ? (
              <Button type="button" size="sm" variant="ghost" aria-label={`Remove option ${i + 1}`} onClick={() => {
                  setOptions(options.filter((x) => x.key !== o.key))
                  // A later option reuses the number, and must not arrive already marked right.
                  if (right === o.key) setRight(null)
                }}
              >
                Remove
              </Button>
            ) : null}
          </div>
        ))}
        {options.length < 26 ? (
          <Button type="button" size="sm" variant="outline" className="self-start" onClick={() => setOptions([...options, { key: Math.max(...options.map((x) => x.key)) + 1, body: "" }])}>
            Add option
          </Button>
        ) : null}
      </fieldset>
      <div className="flex flex-col gap-1">
        <Label htmlFor="question-marks">Marks</Label>
        <Input id="question-marks" inputMode="decimal" className="max-w-24" value={marks} onChange={(e) => setMarks(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="question-explanation">Explanation (optional)</Label>
        <Textarea id="question-explanation" maxLength={2000} value={explanation} onChange={(e) => setExplanation(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="question-image">Picture (optional)</Label>
        {image && !file ? (
          <p className="flex items-center gap-2 text-sm">
            {had?.imageFileId === image ? <Picture questionId={had.id} /> : null}
            <Button type="button" size="sm" variant="ghost" onClick={() => setImage(null)}>
              Remove picture
            </Button>
          </p>
        ) : null}
        {uploadsOn ? (
          <>
            <Input id="question-image" type="file" accept={IMAGE_TYPES.join(",")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <p className="text-sm text-muted-foreground">{IMAGE_HINT}</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Pictures cannot be uploaded yet. Please contact the office.</p>
        )}
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** The picture a question already has. Its address lasts a few minutes, so it is asked for when the dialog opens. */
function Picture({ questionId }: { questionId: string }) {
  const { data, error } = useLoad<{ url: string }>(`/lecturer/questions/${questionId}/image`)
  if (!data) return <span className="text-muted-foreground">{error ? "The picture could not be shown." : "Loading picture…"}</span>
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={data.url} alt="The question's picture" className="max-h-32 rounded-md border" />
}
