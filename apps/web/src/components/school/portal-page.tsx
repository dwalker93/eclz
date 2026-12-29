"use client"

import type { ReactNode } from "react"

import { ChildPicker } from "@/components/billing/child-picker"
import { PortalPageHeader } from "@/components/portal-page-header"

/** `below` is about the person signed in rather than one child, so it stays put when the child changes. */
type Props = { title: string; description: string; below?: ReactNode; children: (base: string) => ReactNode }

function Frame({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader title={title} description={description} />
      {children}
    </main>
  )
}

export function StudentPage({ title, description, below, children }: Props) {
  return (
    <Frame title={title} description={description}>
      {children("/student")}
      {below}
    </Frame>
  )
}

/** A teacher's page is about the person signed in: there is nobody to choose. */
export function LecturerPage({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Frame title={title} description={description}>
      {children}
    </Frame>
  )
}

/** The same page for a parent, about whichever linked child is chosen. */
export function ParentPage({ title, description, below, children }: Props) {
  return (
    <Frame title={title} description={description}>
      <ChildPicker>{(childId) => children(`/parent/children/${childId}`)}</ChildPicker>
      {below}
    </Frame>
  )
}
