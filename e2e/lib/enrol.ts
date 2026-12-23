/** The two calls that enrol an authenticator, apart from Playwright so the order of saving can be tested. */
export async function enrolAndSave<T>(io: {
  post: (path: string, data: unknown) => Promise<any>;
  password: string;
  save: (secret: string) => void;
  code: (secret: string) => Promise<string>;
}): Promise<T> {
  const begin = await io.post("/auth/mfa/begin", { password: io.password });
  // Saved before the confirm: once the server accepts it, a lost response or a stopped run must not lose the only copy of the key. A key that was
  // never accepted does no harm: the next password sign-in is restricted to `mfa_setup`, enrols again and overwrites it.
  io.save(begin.secret);
  return io.post("/auth/mfa/confirm", { code: await io.code(begin.secret) });
}
