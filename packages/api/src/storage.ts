import { AwsClient } from "aws4fetch";

/** Where uploaded files are kept. The one implementation speaks the S3 API, which Cloudflare R2 provides. */
export interface FileStore {
  /** A link that lets a browser PUT one object with this content type, for a few minutes. */
  putUrl(key: string, type: string): Promise<string>;
  /** A link that lets a browser read one object, for a few minutes. */
  getUrl(key: string): Promise<string>;
  /** The size in bytes, or null when there is no such object. */
  size(key: string): Promise<number | null>;
  /** A part of an object: `bytes=0-15` for its start, `bytes=-1000` for its end. */
  read(key: string, range: string): Promise<Uint8Array>;
  /** False when there is nothing at `from`. */
  copy(from: string, to: string): Promise<boolean>;
  remove(key: string): Promise<void>;
  /** Asks the bucket to list at most one object, changing nothing. Null when it answers, else what it said. */
  check(): Promise<string | null>;
}

export type R2Settings = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Only for testing against a local stand-in; R2's own address is used otherwise. */
  endpoint?: string;
};

export const PUT_SECONDS = 600;
export const GET_SECONDS = 300;

export function createR2Store(o: R2Settings): FileStore {
  const client = new AwsClient({ accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey, service: "s3", region: "auto", retries: 2 });
  const base = `${(o.endpoint ?? `https://${o.accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, "")}/${o.bucket}`;
  // Keys are made by this app from letters, digits, `-`, `.` and `/`, so they need no escaping.
  const url = (key: string) => `${base}/${key}`;

  async function signed(key: string, method: "PUT" | "GET", seconds: number, headers?: Record<string, string>) {
    const target = new URL(url(key));
    target.searchParams.set("X-Amz-Expires", String(seconds));
    const request = await client.sign(target.toString(), { method, ...(headers ? { headers } : {}), aws: { signQuery: true, allHeaders: true } });
    return request.url;
  }

  const failed = (what: string, status: number) => new Error(`file storage could not ${what} (${status})`);

  return {
    putUrl: (key, type) => signed(key, "PUT", PUT_SECONDS, { "content-type": type }),
    getUrl: (key) => signed(key, "GET", GET_SECONDS),
    async size(key) {
      // `identity` so that the length is of the file itself, not of a compressed copy of it.
      const res = await client.fetch(url(key), { method: "HEAD", headers: { "accept-encoding": "identity" } });
      if (res.status === 404) return null;
      const length = res.headers.get("content-length");
      if (!res.ok || length === null) throw failed("check a file", res.status);
      return Number(length);
    },
    async read(key, range) {
      const res = await client.fetch(url(key), { headers: { range } });
      if (!res.ok) throw failed("read a file", res.status);
      return new Uint8Array(await res.arrayBuffer());
    },
    async copy(from, to) {
      const res = await client.fetch(url(to), { method: "PUT", headers: { "x-amz-copy-source": `/${o.bucket}/${from}` } });
      if (res.status === 404) return false;
      // A copy can answer 200 and still carry an error in its body.
      const body = await res.text();
      if (!res.ok || body.includes("<Error>")) throw failed("keep a file", res.status);
      return true;
    },
    async remove(key) {
      const res = await client.fetch(url(key), { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw failed("remove a file", res.status);
    },
    async check() {
      try {
        const res = await client.fetch(`${base}?list-type=2&max-keys=1`, { signal: AbortSignal.timeout(8000) });
        await res.body?.cancel();
        if (res.ok) return null;
        if (res.status === 401 || res.status === 403) return "The storage service refused the access key.";
        if (res.status === 404) return "The storage service has no bucket with that name.";
        return `The storage service answered with an error (${res.status}).`;
      } catch {
        return "The storage service could not be reached.";
      }
    },
  };
}

/** The bucket settings from the environment, or none: uploading needs all four. Some but not all is a mistake worth naming. */
export function r2FromEnv(env: Record<string, string | undefined>): R2Settings | undefined {
  const names = ["R2_ACCOUNT_ID", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"];
  const unset = names.filter((name) => !env[name]);
  if (unset.length > 0) {
    if (unset.length < names.length) console.warn(`uploads are off; also set ${unset.join(", ")}`);
    return undefined;
  }
  return { accountId: env.R2_ACCOUNT_ID!, bucket: env.R2_BUCKET!, accessKeyId: env.R2_ACCESS_KEY_ID!, secretAccessKey: env.R2_SECRET_ACCESS_KEY!, ...(env.R2_ENDPOINT ? { endpoint: env.R2_ENDPOINT } : {}) };
}
