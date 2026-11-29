/** Only a path on this site: anything else (another address, `//host`, `/\host`) goes to the dashboard. */
export function safeNext(next: string | null): string {
  return next && /^\/(?![/\\])/.test(next) ? next : "/"
}
