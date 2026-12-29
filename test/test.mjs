// The action on pull requests made here, with an imitation of the API of GitHub: node test/test.mjs QUOD [FOLDER FOR THE REPORTS]
import assert from "node:assert";
import { spawn, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// on GitHub, said on the page of the run too: its log is only for those who signed in
process.on("uncaughtException", e => { console.log((process.env.GITHUB_ACTIONS ? "::error::" : "") + String(e.stack).slice(0, 3000).replace(/%/g, "%25").replace(/\r?\n/g, "%0A")); process.exit(1); });

const here = dirname(fileURLToPath(import.meta.url)), top = mkdtempSync(join(tmpdir(), "qa-")), out = process.argv[3];
const quod = process.argv[2] ? resolve(process.argv[2]) : ""; // without one, the action downloads it
const comments = [];
let denied = false;
const server = createServer((q, r) => {
  let body = "";
  q.on("data", d => { body += d; }).on("end", () => {
    const say = (s, x) => { r.writeHead(s, { "content-type": "application/json" }); r.end(JSON.stringify(x)); };
    if (q.method === "GET") return say(200, comments);
    if (denied) return say(403, {});
    if (q.method === "POST") { comments.push({ id: comments.length + 1, user: { type: "Bot" }, body: JSON.parse(body).body }); return say(201, {}); }
    comments.find(c => q.url.endsWith("/" + c.id)).body = JSON.parse(body).body;
    say(200, {});
  });
});
await new Promise(r => server.listen(0, "127.0.0.1", r));

const PRICE = `enum Client { Standard, Loyal, Partner }

// in percent
fn discount(client: Client) -> int {
  match client { Standard => 0, Loyal => 5, Partner => 10 }
}

fn left(client: Client, amount: int) -> int {
  amount - amount * discount(client) / 100
}

fn shipping(left: int) -> int {
  if left >= 50 { 0 } else { 6 }
}

fn price(client: Client, amount: int) -> int
  requires amount >= 0
  ensures result == left(client, amount) + shipping(left(client, amount))
{
  let rest = left(client, amount);
  return rest + shipping(rest);
}
`;
const REFUND = `fn refund(paid: int, days: int) -> int
  requires paid >= 0 && days >= 0
  ensures result == if days <= 14 { paid } else { if days <= 30 { paid / 2 } else { 0 } }
{
  if days <= 14 { paid } else { if days <= 30 { paid / 2 } else { 0 } }
}

fn fee(days: int) -> int
  requires days >= 0
  ensures result == if days <= 14 { 0 } else { 3 }
{
  if days <= 14 { 0 } else { 3 }
}
`;

let n = 0;
// A pull request that makes these changes (path: new text, or null), as GitHub checks it out: the merge, alone in its history.
async function pr(name, changes, { inputs = {}, event = "pull_request" } = {}) {
  const origin = join(top, "o" + ++n), work = join(top, "w" + n);
  const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "core.autocrlf=false", ...a], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const write = (f, t) => { const p = join(origin, f); if (t === null) return rmSync(p); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t); };
  mkdirSync(join(origin, "sealed"), { recursive: true });
  git(origin, "init", "-q", "-b", "main");
  write("rules/price.quod", PRICE); write("rules/refund.quod", REFUND); write("README.md", "a\n");
  for (const f of ["rules.quod", "contracts.lock"]) cpSync(join(here, f), join(origin, "sealed", f));
  git(origin, "add", "."); git(origin, "commit", "-qm", "base");
  git(origin, "checkout", "-q", "-b", "change");
  for (const [f, t] of Object.entries(changes)) write(f, t);
  git(origin, "add", "-A"); git(origin, "commit", "-qm", "change");
  const head = git(origin, "rev-parse", "HEAD");
  git(origin, "checkout", "-q", "main"); write("other.txt", "b\n"); git(origin, "add", "."); git(origin, "commit", "-qm", "main moves on");
  const old = git(origin, "rev-parse", "main~1");
  git(origin, "merge", "-q", "--no-ff", "-m", "merge", "change"); git(origin, "update-ref", "refs/pull/7/merge", "HEAD"); git(origin, "reset", "-q", "--hard", "HEAD^1");
  mkdirSync(work); git(work, "init", "-q"); git(work, "config", "core.autocrlf", "false"); git(work, "remote", "add", "origin", pathToFileURL(origin).href);
  git(work, "fetch", "-q", "--no-tags", "--depth=1", "origin", "+refs/pull/7/merge:refs/remotes/pull/7/merge"); git(work, "checkout", "-q", "refs/remotes/pull/7/merge");
  const f = k => join(top, k + n);
  writeFileSync(f("event"), JSON.stringify({ pull_request: { number: 7, base: { ref: "main", sha: old }, head: { sha: head, repo: { full_name: "shop/rules" } } } }));
  writeFileSync(f("summary"), ""); writeFileSync(f("output"), "");
  const env = { ...process.env, GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: f("event"), GITHUB_WORKSPACE: work, GITHUB_STEP_SUMMARY: f("summary"), GITHUB_OUTPUT: f("output"),
    GITHUB_REPOSITORY: "shop/rules", GITHUB_SERVER_URL: "https://github.com", GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, INPUT_TOKEN: "t", INPUT_VERSION: "1.12.0", "INPUT_QUOD-PATH": quod };
  for (const [k, v] of Object.entries(inputs)) env["INPUT_" + k.toUpperCase()] = v;
  const p = spawn(process.execPath, [join(here, "../index.js")], { env, cwd: work });
  let log = "";
  for (const s of [p.stdout, p.stderr]) s.setEncoding("utf8").on("data", d => { log += d; });
  const status = await new Promise(r => p.on("close", r)), summary = readFileSync(f("summary"), "utf8");
  if (out) writeFileSync(join(out, name + ".md"), summary + "\n\n---\n" + log);
  console.log(`${name}: exit ${status}`);
  return { status, log, summary, output: readFileSync(f("output"), "utf8"), last: comments.length ? comments[comments.length - 1].body : "" };
}

let r = await pr("nothing", { "README.md": "c\n" });
assert.equal(r.status, 0, r.log); assert.equal(comments.length, 0);

r = await pr("changes", { "rules/price.quod": PRICE.replace("Partner => 10", "Partner => 15"), "rules/refund.quod": REFUND.replaceAll("days <= 30", "days < 30") });
assert.equal(r.status, 0, r.log); assert.equal(comments.length, 1);
for (const t of ["### Quodlang: the results of 2 functions change", "the result changes **only when client is Partner** (proved)", "This comes from discount: price itself is as before.", "| Partner | 55 | 50 | **53** | +3 |", "| 100 | 30 | 50 | **0** | −50 |",
  "1 other function: nothing changes.", "The code keeps its contracts (proved, 2 programs).", "a definition in <code>rules/price.quod</code>", "/shop/rules/blob/"]) assert(r.last.includes(t), t + "\n" + r.last);
assert(!r.last.includes("other.txt") && r.output.includes("changed=2"));

r = await pr("broken", { "rules/refund.quod": REFUND.replace("ensures result == if days <= 14", "ensures result == if days <= 10") });
assert.equal(r.status, 1); assert.equal(comments.length, 1); // the same comment, written again
assert(r.last.includes("### Quodlang: the code breaks a contract") && r.last.includes("does not keep its contract when **paid = 1, days = 14**"), r.last);
assert(/::error file=rules\/refund\.quod,line=5,.*title=Quodlang::refund: cannot prove/.test(r.log), r.log);

// how the program reaches the values that break it
r = await pr("story", { "rules/card.quod": readFileSync(join(here, "card.quod"), "utf8") });
assert.equal(r.status, 1); assert(/It can happen:<br><code>new&#95;card\(\)<\/code>.*<br>1\. <code>look\(.*<br>4\. <code>pay\(/.test(r.last), r.last);

r = await pr("rewritten", { "rules/refund.quod": REFUND.replace("{\n  if days <= 14 { 0 } else { 3 }", "{\n  let late = days > 14;\n  if late { 3 } else { 0 }") });
assert.equal(r.status, 0, r.log); assert(r.last.includes("### Quodlang: no result changes"), r.last);

const rules = readFileSync(join(here, "rules.quod"), "utf8").replace(/\r/g, "");
r = await pr("sealed", { "sealed/rules.quod": rules.replace("goods >= 300", "goods >= 200") });
assert.equal(r.status, 1); assert(r.last.includes("a sealed rule changes, a person has to approve it"), r.last);

r = await pr("lock", { "sealed/contracts.lock": null });
assert(r.last.includes("contracts.lock") && r.last.includes("approves them"), r.last);

r = await pr("mixed", { "rules/refund.quod": null, "rules/price.quod": PRICE.replace("rest + shipping(rest)", "rest + "), "it's @new_#1.quod": "fn f(x: int) -> int\n  ensures result == 2 * x\n{ x + x }\n" });
assert.equal(r.status, 1); assert(r.last.includes("is deleted") && r.last.includes("is new") && !/[^;]@new|#1\./.test(r.last.replace(/href="[^"]*"/g, "")), r.last);

r = await pr("folder", { "README.md": "d\n" }, { inputs: { "working-directory": "rules" } });
assert.equal(r.status, 0, r.log);

r = await pr("unsafe", { "README.md": "e\n" }, { event: "pull_request_target" });
assert(r.status === 1 && r.log.includes("use the event pull_request"));

denied = true;
r = await pr("fork", { "rules/price.quod": PRICE.replace("Partner => 10", "Partner => 15") });
assert.equal(r.status, 0, r.log); assert(r.log.includes("::notice") && r.summary.includes("only when client is Partner"));

server.close();
rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
console.log("ok");
