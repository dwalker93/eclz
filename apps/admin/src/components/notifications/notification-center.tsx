"use client"

import { useState } from "react"
import type { KeyboardEvent, ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  BellRingIcon,
  FileTextIcon,
  InfoIcon,
  SendIcon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react"

import { DeliveryLog } from "@/components/notifications/delivery-log"
import { NotificationConfiguration } from "@/components/notifications/notification-configuration"
import { NotificationTemplates } from "@/components/notifications/notification-templates"

type NotificationsTab = "delivery" | "configuration" | "templates"

const tabOrder: NotificationsTab[] = ["delivery", "configuration", "templates"]

const tabLabels: Record<NotificationsTab, string> = {
  delivery: "Delivery log",
  configuration: "Configuration",
  templates: "Templates",
}

const tabIcons: Record<NotificationsTab, ReactNode> = {
  delivery: <SendIcon aria-hidden="true" />,
  configuration: <SlidersHorizontalIcon aria-hidden="true" />,
  templates: <FileTextIcon aria-hidden="true" />,
}

export function NotificationCenter() {
  const [activeTab, setActiveTab] = useState<NotificationsTab>("delivery")
  const [notice, setNotice] = useState<string | null>(null)

  function selectTab(tab: NotificationsTab) {
    setActiveTab(tab)
    setNotice(null)
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const currentIndex = tabOrder.indexOf(activeTab)
    let nextIndex = currentIndex

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault()
      nextIndex = (currentIndex + 1) % tabOrder.length
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault()
      nextIndex = (currentIndex - 1 + tabOrder.length) % tabOrder.length
    } else if (event.key === "Home") {
      event.preventDefault()
      nextIndex = 0
    } else if (event.key === "End") {
      event.preventDefault()
      nextIndex = tabOrder.length - 1
    } else {
      return
    }

    const nextTab = tabOrder[nextIndex]
    if (!nextTab) return

    selectTab(nextTab)
    document.getElementById(`ntf-tab-${nextTab}`)?.focus()
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
              Notifications
              <Badge variant="outline" className="rounded-full">
                <BellRingIcon aria-hidden="true" />
                Delivery &amp; channels
              </Badge>
            </h1>
            <p className="max-w-3xl text-sm text-muted-foreground">
              See what was sent and repair what was not, switch SMS on or off,
              and change the wording of messages.
            </p>
          </div>
        </div>

        {notice ? (
          <div
            role="status"
            className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm"
          >
            <div className="flex items-start gap-2">
              <InfoIcon
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span>{notice}</span>
            </div>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setNotice(null)}
              aria-label="Dismiss message"
            >
              <XIcon />
            </Button>
          </div>
        ) : null}

        <div
          role="tablist"
          aria-label="Notification sections"
          onKeyDown={handleTabKeyDown}
          className="inline-flex w-fit flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1"
        >
          {tabOrder.map((tab) => (
            <TabButton
              key={tab}
              id={`ntf-tab-${tab}`}
              controls="ntf-panel"
              isActive={activeTab === tab}
              icon={tabIcons[tab]}
              label={tabLabels[tab]}
              onClick={() => selectTab(tab)}
            />
          ))}
        </div>

        <div
          id="ntf-panel"
          role="tabpanel"
          aria-labelledby={`ntf-tab-${activeTab}`}
          tabIndex={0}
          className="flex flex-col gap-4 focus-visible:outline-none"
        >
          {activeTab === "delivery" ? (
            <DeliveryLog onNotify={setNotice} />
          ) : activeTab === "configuration" ? (
            <NotificationConfiguration onNotify={setNotice} />
          ) : (
            <NotificationTemplates onNotify={setNotice} />
          )}
        </div>
      </div>
    </main>
  )
}

function TabButton({
  id,
  controls,
  isActive,
  icon,
  label,
  onClick,
}: {
  id: string
  controls: string
  isActive: boolean
  icon: ReactNode
  label: string
  onClick: () => void
}) {
  return (
    <button
      id={id}
      type="button"
      role="tab"
      aria-selected={isActive}
      aria-controls={controls}
      tabIndex={isActive ? 0 : -1}
      onClick={onClick}
      className={
        isActive
          ? "inline-flex items-center gap-1.5 rounded-md bg-background px-3 py-1.5 text-sm font-medium text-foreground shadow-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&>svg]:size-4"
          : "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&>svg]:size-4"
      }
    >
      {icon}
      {label}
    </button>
  )
}
