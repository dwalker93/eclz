"use client"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Label } from "@workspace/ui/components/label"
import { Switch } from "@workspace/ui/components/switch"
import { BellIcon, BellRingIcon, MailIcon, MessageSquareIcon } from "lucide-react"
import type { LucideIcon } from "lucide-react"

import { channelBlock, channelLabels } from "@/hooks/notifications/notification-view"
import type { Channel } from "@/hooks/notifications/types"
import { useChannels, useSetChannel } from "@/hooks/notifications/use-notifications"

const channelIcons: Record<Channel, LucideIcon> = {
  in_app: BellIcon,
  email: MailIcon,
  sms: MessageSquareIcon,
  push: BellRingIcon,
}

export function NotificationConfiguration({ onNotify }: { onNotify: (message: string) => void }) {
  const query = useChannels()
  const save = useSetChannel()

  if (!query.data) {
    return query.error ? (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border p-4 text-sm">
        <p>{query.error.message}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
          Try again
        </Button>
      </div>
    ) : (
      <p className="text-sm text-muted-foreground">Loading…</p>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {save.error ? (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {save.error.message}
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <ChannelCard channel="in_app" state="Always on">
          <p className="text-sm text-muted-foreground">Kept in each person&apos;s inbox. It cannot be switched off.</p>
        </ChannelCard>
        {query.data.channels.map((c) => {
          const block = channelBlock(c)
          return (
            <ChannelCard key={c.channel} channel={c.channel} state={c.enabled ? "On" : block ? "Not available" : "Off"}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex flex-col gap-0.5">
                  <Label htmlFor={`channel-switch-${c.channel}`} className="text-sm font-medium">
                    Send by {channelLabels[c.channel]}
                  </Label>
                  <span className="text-xs text-muted-foreground">
                    {block ?? (c.enabled ? "New messages are sent on this channel." : "No messages are created for this channel.")}
                  </span>
                </div>
                <Switch
                  id={`channel-switch-${c.channel}`}
                  checked={c.enabled}
                  // Turning off stays possible for a channel that can no longer send.
                  disabled={save.isPending || (!c.enabled && block !== null)}
                  onCheckedChange={(enabled) => {
                    save.mutate(
                      { channel: c.channel, enabled },
                      { onSuccess: () => onNotify(`${channelLabels[c.channel]} switched ${enabled ? "on" : "off"}.`) }
                    )
                  }}
                />
              </div>
            </ChannelCard>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Provider keys are set in the server environment and are never shown or edited here.
      </p>
    </div>
  )
}

function ChannelCard({ channel, state, children }: { channel: Channel; state: string; children: React.ReactNode }) {
  const Icon = channelIcons[channel]
  return (
    <Card size="sm" className="gap-3">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
            {channelLabels[channel]}
          </span>
          <span className="text-xs font-normal text-muted-foreground">{state}</span>
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}
