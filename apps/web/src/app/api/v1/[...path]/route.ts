import { createAppApi, stripBasePath } from "@/server/api"

// The API of packages/api (sign-in, admin, lecturer, student and parent routes), served from this app so the browser calls it on the same origin.
// Never cached, never prerendered.
export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const maxDuration = 30

let api: ReturnType<typeof createAppApi> | undefined

async function handle(request: Request): Promise<Response> {
  try {
    api ??= createAppApi()
  } catch (e) {
    // Missing configuration: the log names the setting, the caller learns nothing.
    console.error("api is not configured", e instanceof Error ? e.message : e)
    return Response.json({ error: { code: "not_configured", message: "Not available" } }, { status: 503 })
  }
  return api.fetch(stripBasePath(request))
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS }
