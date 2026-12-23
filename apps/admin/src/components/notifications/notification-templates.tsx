"use client"

import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { PencilIcon } from "lucide-react"

import { NotificationChannelBadge } from "@/components/notifications/notification-badges"
import { TemplateEditDialog } from "@/components/notifications/template-edit-dialog"
import { channelLabels, eventLabel } from "@/hooks/notifications/notification-view"
import type { Template } from "@/hooks/notifications/types"
import { useTemplates } from "@/hooks/notifications/use-notifications"

export function NotificationTemplates({ onNotify }: { onNotify: (message: string) => void }) {
  const query = useTemplates()
  const [editing, setEditing] = useState<Template | null>(null)
  const [open, setOpen] = useState(false)

  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b px-4 py-4 sm:px-6">
        <CardTitle>Message wording</CardTitle>
        <CardDescription>
          For SMS, email and push. In-app messages use the built-in wording. A change applies to messages created after you save. A message still waiting, or sent again, also takes the new wording if this wording had been saved before it was created.
        </CardDescription>
      </CardHeader>

      {!query.data ? (
        query.error ? (
          <div role="alert" className="flex flex-col items-start gap-3 p-6 text-sm">
            <p>{query.error.message}</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
              Try again
            </Button>
          </div>
        ) : (
          <p className="p-6 text-sm text-muted-foreground">Loading…</p>
        )
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">Event</TableHead>
              <TableHead className="text-muted-foreground">Channel</TableHead>
              <TableHead className="text-muted-foreground">Message</TableHead>
              <TableHead className="w-24 pr-4 text-right sm:pr-6">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.data.templates.map((t) => (
              <TableRow key={`${t.event}:${t.channel}`} className="align-top">
                <TableCell className="py-3 pl-4 text-sm font-medium sm:pl-6">{eventLabel(t.event)}</TableCell>
                <TableCell className="py-3">
                  <NotificationChannelBadge channel={t.channel} />
                </TableCell>
                <TableCell className="py-3">
                  <div className="flex items-center gap-2">
                    <span className="block max-w-[28rem] truncate text-sm text-muted-foreground">{t.body}</span>
                    {t.custom ? (
                      <Badge variant="outline" className="shrink-0 rounded-full">
                        Changed
                      </Badge>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell className="py-3 pr-4 text-right sm:pr-6">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditing(t)
                      setOpen(true)
                    }}
                    aria-label={`Edit ${eventLabel(t.event)} ${channelLabels[t.channel]} wording`}
                  >
                    <PencilIcon data-icon="inline-start" />
                    Edit
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <TemplateEditDialog template={editing} open={open} onOpenChange={setOpen} onSaved={onNotify} />
    </Card>
  )
}
