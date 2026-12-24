// Garde-manger's Web Push keys (VAPID, hub-apps ADR-038): a plan, then --apply makes the pair. The public key goes into
// push.json (committed: the page subscribes with it); the private key into the brain's secrets store,
// <BRAIN_HOME>\secrets\<push.json secret> (or the path in BRAIN_SECRET_<NAME>), never in git, never printed. A new
// pair ends every device's subscription: --replace only. install.ps1's step `push` runs it.
//
//   pnpm push-keys                 the plan: what exists, what --apply would do; writes nothing
//   pnpm push-keys --apply         makes the pair when there is none
//   pnpm push-keys --apply --replace
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPushKeys, readPushConfig, secretPath, writeVapidKeys } from "@hub/web-kit/push/node";

export interface KeyRun {
  code: number;
  lines: string[];
}

/** The plan or the apply, for the app's folder: its lines and exit code (1 when a key is broken or --apply fails). */
export function pushKeys(root: string, args: readonly string[], env: Record<string, string | undefined> = process.env): KeyRun {
  const apply = args.includes("--apply"), replace = args.includes("--replace");
  const unknown = args.filter((a) => a !== "--apply" && a !== "--replace");
  if (unknown.length) return { code: 2, lines: [`push-keys: unknown argument ${unknown[0]}: --apply, --replace`] };
  const keys = loadPushKeys(root, env);
  const lines: string[] = [];
  const subjectNote = "note: set push.json subject to a contact of yours (mailto:<address> or https://<origin>): the push services ask for it before they deliver";
  if (keys.state === "ready" && !replace) return { code: 0, lines: [`[done] push keys: the public key in push.json, the private key in ${keys.secretFile}`] };
  if (keys.state === "no-subject" && !replace) return { code: 0, lines: [`[done] push keys: the public key in push.json, the private key in ${keys.secretFile}`, subjectNote] };
  if (keys.state === "broken" && !replace) return { code: 1, lines: [`[broken] push keys: ${keys.why}`, "--apply --replace makes a new pair (every device subscribes again)"] };
  const target = secretPath(readPushConfig(root).secret, env);
  if (!apply) {
    lines.push(`[todo] push keys: ${replace ? "a new" : "a"} VAPID pair: the public key into push.json, the private key into ${target} (never printed, never in git)`);
    lines.push(`run: pnpm push-keys --apply${replace ? " --replace" : ""}`);
    return { code: 0, lines };
  }
  try {
    const made = writeVapidKeys(root, { env, replace });
    lines.push(`[made] push keys: the public key ${made.publicKey} in push.json, the private key in ${made.secretFile}`);
    if (keys.state !== "ready" && !readPushConfig(root).subject) lines.push(subjectNote);
    if (replace) lines.push("every device subscribes again (its old subscription was made with the old key)");
    return { code: 0, lines };
  } catch (e) {
    return { code: 1, lines: [`push-keys: ${(e as Error).message}`] };
  }
}

// Run as a script (tsx src/node/push-keys.ts), not when the tests import it.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
  const run = pushKeys(root, process.argv.slice(2));
  for (const l of run.lines) console.log(l);
  process.exitCode = run.code;
}
