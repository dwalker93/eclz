"use client"

import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"

/** A stored picture. Its link is read again before it stops working. */
export function StoredImage({ path, alt }: { path: string; alt: string }) {
  const query = useQuery({
    queryKey: ["stored-file", path],
    queryFn: ({ signal }) => api<{ url: string }>(path, { signal }),
    staleTime: 4 * 60 * 1000,
    gcTime: 4 * 60 * 1000,
  })
  if (query.isError)
    return (
      <p role="alert" className="text-xs text-destructive">
        {query.error.message}
      </p>
    )
  // eslint-disable-next-line @next/next/no-img-element
  return query.data ? <img src={query.data.url} alt={alt} className="max-h-64 max-w-full self-start rounded-lg border object-contain" /> : null
}
