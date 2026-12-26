// The kit's Web Push piece (ADR-038): the store's table, the service worker's handlers, the page's button
// and the key step, whose plan writes nothing and whose apply never prints the private key.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { PUSH_MIGRATION } from "@hub/web-kit/push";
import { pushKeys } from "../src/node/push-keys.ts";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => readFileSync(join(REPO, rel), "utf8");

describe("the push piece's files", () => {
  it("migrates the kit's table of subscriptions", () => {
    expect(read("migrations/0001_push.sql").replace(/\r\n/g, "\n")).toBe(PUSH_MIGRATION);
  });

  it("shows the server's message and opens the app on a tap, in the service worker", () => {
    const sw = read("web/sw.js");
    expect(sw).toMatch(/self\.addEventListener\("push"/);
    expect(sw).toMatch(/showNotification\(/);
    expect(sw).toMatch(/icon: "\/icons\/icon-192\.png"/);
    expect(sw).toMatch(/self\.addEventListener\("notificationclick"/);
    expect(sw).toMatch(/clients\.openWindow\(url\)/);
    expect(sw).toContain('"/kit/push.js"');
  });

  it("offers the notifications from a click, with the kit's helper", () => {
    expect(read("web/app.js")).toMatch(/import\("\/kit\/push\.js"\)/);
    expect(read("web/index.html")).toMatch(/<button id="push-on" type="button" hidden>/);
  });

  it("keeps the public key alone in push.json, and the private key's name", () => {
    const cfg = JSON.parse(read("push.json"));
    // none before the key step, then the 65-byte point (87 base64url characters)
    if (cfg.publicKey !== null) expect(cfg.publicKey).toMatch(/^B[A-Za-z0-9_-]{86}$/);
    expect(cfg.secret).toMatch(/^hub-.+-vapid$/);
    expect(Object.keys(cfg).sort()).toEqual(["publicKey", "secret", "secret_is", "subject"]);
  });
});

describe("the key step", () => {
  let dir = "";
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));
  const app = () => {
    dir = mkdtempSync(join(tmpdir(), "push-app-"));
    writeFileSync(join(dir, "push.json"), JSON.stringify({ publicKey: null, subject: null, secret: "hub-demo-vapid" }));
    return { root: dir, env: { BRAIN_HOME: join(dir, "brain") } };
  };

  it("plans the pair and writes nothing", () => {
    const { root, env } = app();
    const before = read("push.json");
    const run = pushKeys(root, [], env);
    expect(run.code).toBe(0);
    expect(run.lines[0]).toMatch(/^\[todo\] push keys: a VAPID pair/);
    expect(run.lines[0]).toContain(join(root, "brain", "secrets", "hub-demo-vapid"));
    expect(existsSync(join(root, "brain"))).toBe(false);
    expect(JSON.parse(readFileSync(join(root, "push.json"), "utf8")).publicKey).toBeNull();
    expect(read("push.json")).toBe(before);
  });

  it("makes the pair once, never printing the private key", () => {
    const { root, env } = app();
    const run = pushKeys(root, ["--apply"], env);
    expect(run.code).toBe(0);
    const priv = readFileSync(join(root, "brain", "secrets", "hub-demo-vapid"), "ascii");
    expect(run.lines.join("\n")).not.toContain(priv);
    expect(run.lines.at(-1)).toMatch(/subject/);
    expect(pushKeys(root, [], env).lines[0]).toMatch(/^\[done\]/);
    expect(pushKeys(root, ["--apply"], env).lines[0]).toMatch(/^\[done\]/);
    const again = pushKeys(root, ["--apply", "--replace"], env);
    expect(again.lines.join("\n")).toMatch(/subscribes again/);
    expect(readFileSync(join(root, "brain", "secrets", "hub-demo-vapid"), "ascii")).not.toBe(priv);
  });

  it("says a broken pair, and refuses an unknown argument", () => {
    const { root, env } = app();
    writeFileSync(join(root, "push.json"), JSON.stringify({ publicKey: "BAD", subject: null, secret: "hub-demo-vapid" }));
    expect(pushKeys(root, [], env)).toMatchObject({ code: 1, lines: [expect.stringMatching(/^\[broken\] push keys: the private key is missing/), expect.any(String)] });
    expect(pushKeys(root, ["--force"], env).code).toBe(2);
  });
});
