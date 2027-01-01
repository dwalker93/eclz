"use client"

import Link from "next/link"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Skeleton } from "@workspace/ui/components/skeleton"

import { RefreshFailedNotice } from "@/components/refresh-failed-notice"
import { settingState, smsState, type IntegrationStatus, type State } from "@/hooks/integrations/integration-view"
import { useIntegrations, useTestStorage } from "@/hooks/integrations/use-integrations"
import { useOrganization } from "@/hooks/organization/use-organization"
import { formatInstant } from "@/hooks/payments/payment-view"

const VARIANT = { good: "default", bad: "destructive", off: "secondary" } as const

export function IntegrationsSettings() {
  const query = useIntegrations()
  const data = query.data

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Integrations</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            The outside services this system uses. Their keys are kept in the server&apos;s environment settings and are never shown or entered here.
          </p>
        </div>

        {!data ? (
          query.error ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
              <span>{query.error.message}</span>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
                Try again
              </Button>
            </div>
          ) : (
            <div role="status" aria-label="Loading integrations" className="grid gap-4 md:grid-cols-2">
              <Skeleton className="h-40 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          )
        ) : (
          <>
            {query.error ? <RefreshFailedNotice what="integrations" message={query.error.message} retrying={query.isFetching} onRetry={() => void query.refetch()} /> : null}
            <Connections data={data} />
          </>
        )}
      </div>
    </main>
  )
}

function Connections({ data }: { data: IntegrationStatus }) {
  const { sms } = data
  const timeZone = useOrganization().data?.timezone ?? null
  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      <Connection name="SMS" provider="Text.lk" state={smsState(sms)}>
        <p>{sms.lastSentAt ? `Last message sent ${formatInstant(sms.lastSentAt, timeZone)}.` : "No message has been sent yet."}</p>
        <p>
          Failed in the last 7 days: {sms.failedRecently}. Outcome not known: {sms.unconfirmed}.
        </p>
        {sms.configured ? null : <p>Add TEXT_LK_API_TOKEN and TEXT_LK_SENDER_ID to the server settings.</p>}
        <p>
          <Link href="/notifications" className="underline underline-offset-4">
            Open Notifications
          </Link>
        </p>
      </Connection>

      <StorageCard configured={data.storage.configured} />

      <Connection name="Scheduled jobs" provider="Cloudflare Worker" state={settingState(data.jobs.configured)}>
        <p>
          {data.jobs.configured
            ? "This app accepts scheduled calls. This page cannot tell whether the Worker is running: check it in Cloudflare."
            : "Add JOB_SECRET to the server settings. Until then, scheduled calls are refused and messages are not sent."}
        </p>
      </Connection>

      <Connection name="Online payment gateway" provider="Card payments" state={NOT_AVAILABLE}>
        <p>Families cannot pay online. They pay by bank transfer or cash.</p>
      </Connection>
      <Connection name="Email" provider="No provider" state={NOT_AVAILABLE}>
        <p>Nothing is sent by email.</p>
      </Connection>
      <Connection name="Push notifications" provider="No provider" state={NOT_AVAILABLE}>
        <p>Nothing is sent to phones or browsers as a push notification.</p>
      </Connection>
    </div>
  )
}

const NOT_AVAILABLE: State = { label: "Not available", tone: "off" }

function StorageCard({ configured }: { configured: boolean }) {
  const test = useTestStorage()
  return (
    <Connection
      name="File storage"
      provider="Cloudflare R2"
      state={settingState(configured)}
      footer={
        configured ? (
          <div className="flex flex-col items-start gap-2">
            <Button variant="outline" size="sm" onClick={() => test.mutate()} disabled={test.isPending}>
              {test.isPending ? "Testing" : "Test connection"}
            </Button>
            {test.isPending ? null : test.error ? (
              <p role="alert" className="text-sm text-destructive">
                {test.error.message}
              </p>
            ) : test.data ? (
              <p role="status" className={test.data.ok ? "text-sm" : "text-sm text-destructive"}>
                {test.data.ok ? "The bucket answered. This does not check uploading from a browser." : test.data.problem}
              </p>
            ) : null}
          </div>
        ) : null
      }
    >
      <p>{configured ? "Payment slips and teaching materials are kept here." : "Add the four R2_ settings to the server. Until then, nothing can be uploaded or downloaded."}</p>
    </Connection>
  )
}

function Connection({ name, provider, state, footer, children }: { name: string; provider: string; state: State; footer?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card role="region" aria-label={name}>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-col gap-1">
            <CardTitle>{name}</CardTitle>
            <CardDescription>{provider}</CardDescription>
          </div>
          <Badge variant={VARIANT[state.tone]}>{state.label}</Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm text-muted-foreground">{children}</CardContent>
      {footer ? <CardFooter>{footer}</CardFooter> : null}
    </Card>
  )
}
