/**
 * A stand-in for the part of R2's S3 API the app uses, kept in memory: PUT, PUT with a copy source, GET with a range, a listing (empty), HEAD and DELETE, with the
 * CORS answers a browser needs. It checks that a request is signed (in the query or the header), not that the signature is right.
 */
export function startFakeR2(port = 0) {
  const objects = new Map<string, { body: Uint8Array; type: string }>();
  const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "PUT, GET, HEAD", "access-control-allow-headers": "content-type" };
  const server = Bun.serve({
    port,
    async fetch(req) {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      const url = new URL(req.url);
      if (!url.searchParams.has("X-Amz-Signature") && !req.headers.has("authorization")) return new Response("unsigned", { status: 403, headers: cors });
      const path = url.pathname.slice(1);
      const key = path.slice(path.indexOf("/") + 1);
      if (req.method === "GET" && url.searchParams.has("list-type")) return new Response("<ListBucketResult/>");
      const found = objects.get(key);
      if (req.method === "PUT") {
        const source = req.headers.get("x-amz-copy-source");
        if (source) {
          const from = objects.get(source.split("/").slice(2).join("/"));
          if (!from) return new Response("<Error/>", { status: 404 });
          objects.set(key, from);
          return new Response("<CopyObjectResult/>");
        }
        objects.set(key, { body: new Uint8Array(await req.arrayBuffer()), type: req.headers.get("content-type") ?? "application/octet-stream" });
        return new Response(null, { headers: cors });
      }
      if (req.method === "DELETE") {
        objects.delete(key);
        return new Response(null, { status: 204 });
      }
      if (!found) return new Response("<Error/>", { status: 404, headers: cors });
      if (req.method === "HEAD") return new Response(null, { headers: { ...cors, "content-length": String(found.body.length), "content-type": found.type } });
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
      const body = !range ? found.body : range[1] ? found.body.slice(Number(range[1]), Number(range[2] || found.body.length) + 1) : found.body.slice(-Number(range[2]));
      return new Response(body as BodyInit, { status: range ? 206 : 200, headers: { ...cors, "content-type": found.type } });
    },
  });
  return { url: `http://localhost:${server.port}`, objects, stop: () => server.stop(true) };
}
