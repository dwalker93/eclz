/** Used by run.sh: a local stand-in for file storage, so uploads can be tried without a Cloudflare account. */
import { startFakeR2 } from "../../packages/api/test/support/fake-r2";

console.log(startFakeR2(Number(process.argv[2])).url);
