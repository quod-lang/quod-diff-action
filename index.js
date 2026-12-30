// Runs quod on the programs that a pull request touches, and says what it found: a comment, the summary of the run, and a
// line of the file for each error. It has no dependency, and runs nothing of what the pull request contains.
"use strict";
const { execFileSync, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

// The archives of the release that this version of the action was tried with.
const SHA256 = {
  "quod-1.13.0-linux-x64.tar.gz": "e9e19b18336c449a0d0050e3a1709424f36c8a0d505582510b6981abecbef39f",
  "quod-1.13.0-osx-arm64.tar.gz": "9a033ee8161ac7482e686e7e81bebfbd5655898bad61956c70ffdaaf3446bdc6",
  "quod-1.13.0-win-x64.zip": "f6508e419b247ba75bcc74425e63423822cad1a5fe611eee34c647692f4dbf56",
};
const HELP = "https://github.com/quod-lang/quod-diff-action#what-the-comment-says";

const env = process.env, input = k => (env["INPUT_" + k.toUpperCase()] || "").trim();
const command = (name, props, text) => {
  const data = s => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const p = Object.entries(props).filter(([, v]) => v).map(([k, v]) => `${k}=${data(v).replace(/:/g, "%3A").replace(/,/g, "%2C")}`).join(",");
  console.log(`::${name}${p ? " " + p : ""}::${data(text)}`);
};
const output = (k, v) => { if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`); };
const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const attempt = f => { try { return f(); } catch { return null; } };

// --- quod --------------------------------------------------------------------------------------

async function quodProgram() {
  if (input("quod-path")) return input("quod-path");
  const version = input("version");
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`the version of quod is written like 1.12.0, not ${version}`);
  const system = { "linux-x64": "linux-x64.tar.gz", "darwin-arm64": "osx-arm64.tar.gz", "win32-x64": "win-x64.zip" }[`${process.platform}-${process.arch}`];
  if (!system) throw new Error(`there is no quod for ${process.platform} ${process.arch}: use ubuntu-latest`);
  const name = `quod-${version}-${system}`, folder = fs.mkdtempSync(path.join(env.RUNNER_TEMP || require("node:os").tmpdir(), "quod-"));
  const r = await fetch(`https://github.com/quod-lang/quodlang/releases/download/v${version}/${name}`);
  if (!r.ok) throw new Error(`${name}: the download answered ${r.status}`);
  const bytes = Buffer.from(await r.arrayBuffer()), sum = createHash("sha256").update(bytes).digest("hex");
  if (SHA256[name] && SHA256[name] !== sum) throw new Error(`${name} is not the file that was published`);
  fs.writeFileSync(path.join(folder, name), bytes);
  // the tar of Windows opens a zip; the one of Git, which can come first there, does not
  const tar = process.platform === "win32" ? path.join(env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  execFileSync(tar, ["-xf", name], { cwd: folder });
  const exe = process.platform === "win32" ? "quod.exe" : "quod";
  const found = [folder, ...fs.readdirSync(folder, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => path.join(folder, d.name))].map(d => path.join(d, exe)).find(f => fs.existsSync(f));
  if (!found) throw new Error(`${exe} is not in ${name}`);
  return found;
}

function runner(program) {
  const run = args => {
    const r = spawnSync(program, args, { encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.error) throw r.error;
    return r;
  };
  const list = args => {
    const r = run([...args, "--json"]), x = attempt(() => JSON.parse(r.stdout));
    if (!Array.isArray(x)) throw new Error((r.stderr || r.stdout || `quod gave no answer (exit code ${r.status})`).trim());
    return x;
  };
  return { run, list };
}

// The version that the pull request changes: GitHub checks out a merge of the two, whose first parent it is.
function base(event) {
  if (input("compare-with")) {
    const v = input("compare-with"), sha = [v, "origin/" + v].map(n => attempt(() => git("rev-parse", "--verify", "--quiet", "--end-of-options", n + "^{commit}"))).find(Boolean);
    if (!sha) throw new Error(`${v} is not in this checkout: give fetch-depth: 0 to actions/checkout`);
    return { sha, name: v };
  }
  const pr = event.pull_request;
  if (!pr) throw new Error("outside a pull request, say with compare-with which version to compare with");
  const merged = git("rev-parse", "HEAD") !== pr.head.sha;
  const parent = () => merged && attempt(() => git("rev-parse", "--verify", "--quiet", "HEAD^2")) && git("rev-parse", "HEAD^1");
  let sha = parent();
  if (!sha && merged) {
    attempt(() => git("fetch", "--quiet", "--no-tags", "--deepen=1", "origin", `refs/pull/${Number(pr.number)}/merge`));
    sha = parent();
  }
  if (!sha) sha = attempt(() => git("merge-base", pr.base.sha, "HEAD"));
  if (!sha) throw new Error("the version before the pull request is not in this checkout: give fetch-depth: 0 to actions/checkout");
  return { sha, name: pr.base.ref };
}

// The proofs that quod remembers beside a program could come with the pull request: here, everything is proved again.
function forget(folder) {
  for (const d of fs.readdirSync(folder, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name === ".git" || d.name === "node_modules") continue;
    if (d.name === ".quod-cache") fs.rmSync(path.join(folder, d.name), { recursive: true, force: true });
    else forget(path.join(folder, d.name));
  }
}

// --- the text ----------------------------------------------------------------------------------

// What comes from a program is text, never Markdown or HTML; it names no person and no issue (@, #) by accident.
const safe = s => String(s).replace(/\s+/g, " ").replace(/[&<>"'`*_[\]\\|~]/g, c => `&#${c.charCodeAt(0)};`);
const plain = s => safe(s).replace(/&#\d+;|[@#]/g, c => c.length > 1 ? c : c + "&#8203;");
const code = s => `<code>${safe(s)}</code>`;
const count = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const isWord = v => Array.isArray(v) && v.length === 1 && typeof v[0] === "string";
const isPlain = v => typeof v !== "object" || isWord(v);
const word = v => isWord(v) ? v[0] : typeof v === "string" ? v : JSON.stringify(v);
const values = o => Object.entries(o).map(([k, v]) => `${k} = ${word(v)}`).join(", ");
const sentence = s => s[0].toUpperCase() + s.slice(1) + ".";

// The lines that quod diff writes about a function: they start with "name: " and end at an empty line.
const block = (text, name) => text.replace(/\r/g, "").split("\n\n").map(b => b.split("\n").filter(l => l !== "")).find(b => b.length > 0 && b[0].startsWith(name + ": "));

function told(f, lines, where, names) {
  const said = lines[0].slice(f.function.length + 2), m = /^(the result changes)( .*?)?(, and only then)?( \(proved[^)]*\))?$/.exec(said);
  const head = m && m[2] ? `${m[1]} **${plain(m[2].trim())}**${plain((m[3] || "") + (m[4] || ""))}` : plain(said);
  const out = [`**${code(f.function)}**${where ? " in " + where : ""}: ${head}`];
  const xs = f.examples || [], rest = lines.slice(1);
  // a table when it can hold everything: simple values and one result; otherwise the lines as they are
  const simple = !f.new && !f.now_accepted && !f.no_longer_accepted
    && xs.every(x => x.changes.length === 1 && x.changes[0].part === "" && Object.values(x.args).every(isPlain));
  if (!simple) return [...out, `<pre>${rest.map(l => l.replace(/^ {4}/, "").replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`)).join("\n")}</pre>`];
  if (xs.length > 0) {
    const args = Object.keys(xs[0].args), number = s => /^-?\d+$/.test(s), row = cells => `| ${cells.join(" | ")} |`;
    out.push([row([...args.map(plain), plain(names.before), plain(names.now), ""]),
      row([...args.map(a => isWord(xs[0].args[a]) ? ":--" : "--:"), "--:", "--:", "--:"]),
      ...xs.map(x => {
        const c = x.changes[0], by = number(c.old) && number(c.new) ? BigInt(c.new) - BigInt(c.old) : 0n;
        return row([...args.map(a => plain(word(x.args[a]))), plain(c.old), `**${plain(c.new)}**`, by > 0n ? "+" + by : by < 0n ? "−" + -by : ""]);
      })].join("\n"));
  }
  const also = rest.filter(l => /^ {4}\S/.test(l)).map(l => l.trim().replace(/^\((examples: .*)\)$/, "$1")).filter(l => !/^\w+ = /.test(l));
  return also.length ? [...out, also.map(l => plain(sentence(l))).join("<br>")] : out;
}

// The functions of a program that promise something themselves: the others are definitions that they use.
const promises = (source, name) => {
  const text = source.replace(/\/\/.*|"(?:\\.|[^"\\\n])*"/g, ""), at = new RegExp(`\\bfn\\s+${name.split(".").pop()}\\b`).exec(text);
  return !!at && /\b(ensures|property)\b/.test(text.slice(at.index).split(/\{|\n\s*(?:open\s+)?fn\s/)[0]);
};

const isSeal = d => String(d.status).startsWith("sealed");
function title(errors, moved) {
  if (errors.length === 0) return moved === 0 ? "no result changes" : `the results of ${count(moved, "function")} change`;
  if (errors.every(isSeal)) return "a sealed rule changes, a person has to approve it";
  if (errors.every(d => d.kind === "proof" && d.status === "refuted")) return `the code breaks ${errors.length === 1 ? "a contract" : errors.length + " contracts"}`;
  return count(errors.length, "error");
}

// How the program can reach the values that break it, one call on each line, when quod found it.
const story = d => Array.isArray(d.story) && d.story.length > 1
  ? ". It can happen:" + d.story.map((s, i) => `<br>${i ? i + ". " : ""}${code(s.call)} ${plain(s.change || s.state || "")}`).join("") : "";

function complaint(d, link) {
  const at = link(d.file, d.line), fn = d.fn ? code(d.fn) + " in " : "";
  if (isSeal(d)) return `- ${fn}${at}: ${plain(d.message.split(/[:.] /)[0])}. ${plain("The contract that a person sealed is no longer the one of the program.")}`;
  if (d.kind === "proof" && d.status === "refuted" && d.counterexample && Object.keys(d.counterexample).length > 0) return `- ${fn}${at} does not keep its contract when **${plain(values(d.counterexample))}**${story(d)}`;
  let more = "";
  if (d.witness) {
    const { result_a: a, result_b: b, ...args } = d.witness;
    more = `: **${plain(values(args))}**` + (a === undefined ? "" : ` can give ${plain(a)} or ${plain(b)}`);
  }
  return `- ${fn}${at}: ${plain(d.message)}${more}`;
}

// programs: what quod diff --json says, each with text (the same in words), source, and problems (what quod check says).
function report({ programs, locks, from, link, version, now }) {
  // the same error can come from two programs that import the same file
  const errors = [...new Map(programs.flatMap(p => p.problems.filter(d => d.severity === "error")).map(d => [JSON.stringify([path.resolve(d.file), d.line, d.fn, d.message]), d])).values()], live = programs.filter(p => p.status !== "gone");
  const moved = programs.flatMap(p => (p.functions || []).filter(f => f.status !== "same").map(f => ({ ...f, promises: promises(p.source, f.function) }))), names = { before: from.name, now };
  // a definition counts only when nothing that promises something changes with it
  const some = moved.filter(f => f.status === "changes"), changing = some.filter(f => f.promises).length || some.length, out = [`### Quodlang: ${title(errors, changing)}`];
  if (errors.length > 0) out.push(errors.slice(0, 30).map(d => complaint(d, link)).join("\n") + (errors.length > 30 ? `\n- and ${errors.length - 30} more` : ""));
  if (locks.length > 0) out.push(`**${locks.map(f => link(f)).join(", ")} ${locks.length === 1 ? "is" : "are"} changed here**: the contracts that a person sealed. Whoever approves this pull request approves them.`);
  for (const p of programs) {
    const where = link(p.program);
    if (p.status === "gone") { out.push(`${code(p.program)} is deleted.`); continue; }
    if (p.status === "new") { out.push(`${where} is new: there is nothing to compare it with.`); continue; }
    if (p.status === "not_compared") { out.push(`${where} is not compared${p.problems.some(d => d.severity === "error") ? ": see its errors above" : ": " + plain(p.why || "")}.`); continue; }
    if ((p.types || []).length > 0) out.push(`Types of ${where}:`, `<pre>${p.types.join("\n").replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`).replace(/\n\s*\n/g, "\n")}</pre>`);
    const fs = (p.functions || []).filter(f => f.status !== "same");
    for (const f of fs) {
      const lines = block(p.text, f.function) || [`${f.function}: ${f.why || f.status}`];
      if (promises(p.source, f.function)) out.push(...told(f, lines, where, names));
      else out.push(`<details><summary>${code(f.function)}, a definition in ${code(p.program)}, changes too</summary>\n\n${told(f, lines, "", names).join("\n\n")}\n\n</details>`);
    }
  }
  const quiet = live.flatMap(p => (p.functions || []).filter(f => f.status === "same")).length;
  if (moved.length > 0 && quiet > 0) out.push(`${count(quiet, "other function")}: nothing changes.`);
  if (moved.length === 0 && live.some(p => p.status === "same")) out.push(`The contracts give the same results as in ${code(from.name)}.`);
  if (errors.length === 0 && live.length > 0) out.push(`The code keeps its contracts (proved, ${count(live.length, "program")}).`);
  out.push(`<sub>Compared with ${code(from.name)} (${from.sha.slice(0, 7)}) · ${plain(version)} · <a href="${HELP}">how to read this</a></sub>`);
  return { text: out.join("\n\n"), errors, changing, title: title(errors, changing) };
}

// --- GitHub ------------------------------------------------------------------------------------

async function api(method, url, body) {
  const r = await fetch((env.GITHUB_API_URL || "https://api.github.com") + url, {
    method, body: body && JSON.stringify(body),
    headers: { authorization: `Bearer ${input("token")}`, accept: "application/vnd.github+json", "user-agent": "quod-diff-action", "x-github-api-version": "2022-11-28" },
  });
  if (!r.ok) throw Object.assign(new Error(`${method} ${url}: ${r.status}`), { status: r.status });
  return r.json();
}

// One comment for a pull request, written again each time. Without anything to say, only one that is there is written again.
async function comment(event, mark, text) {
  const issue = `/repos/${env.GITHUB_REPOSITORY}/issues/${Number(event.pull_request.number)}/comments`;
  let mine = null;
  for (let page = 1; !mine; page++) {
    const some = await api("GET", `${issue}?per_page=100&page=${page}`);
    mine = some.find(c => c.user && c.user.type === "Bot" && (c.body || "").startsWith(mark));
    if (some.length < 100) break;
  }
  if (!mine && !text) return;
  const body = `${mark}\n${text || "### Quodlang: no result changes\n\nThis pull request no longer touches a Quod program."}`;
  await (mine ? api("PATCH", `/repos/${env.GITHUB_REPOSITORY}/issues/comments/${mine.id}`, { body }) : api("POST", issue, { body }));
}

async function main() {
  if (env.GITHUB_EVENT_NAME === "pull_request_target") throw new Error("use the event pull_request: pull_request_target gives the rights of the repository to a pull request that nobody has read");
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, "utf8")), folder = input("working-directory") || ".";
  process.chdir(path.resolve(env.GITHUB_WORKSPACE || ".", folder));
  const top = git("rev-parse", "--show-toplevel"), from = base(event), quod = runner(await quodProgram());
  forget(".");
  const programs = quod.list(["diff", "--git", from.sha]);
  for (const p of programs) {
    p.problems = p.status === "gone" ? [] : quod.list(["check", p.program]);
    p.source = p.status === "gone" ? "" : fs.readFileSync(p.program, "utf8");
    p.text = (p.functions || []).some(f => f.status !== "same") ? quod.run(["diff", "--git", from.sha, p.program]).stdout : "";
  }
  const locks = git("diff", "--name-only", "-z", "--relative", from.sha, "--", ":(glob)**/contracts.lock").split("\0").filter(Boolean);

  // paths from the root of the repository, for the links and the lines of the files
  const rooted = f => path.relative(fs.realpathSync.native(top), path.join(fs.realpathSync.native(path.dirname(path.resolve(f))), path.basename(f))).split(path.sep).join("/");
  const head = event.pull_request ? event.pull_request.head : null;
  const link = (f, line) => {
    const p = rooted(f), name = plain(p) + (line ? `, line ${line}` : "");
    return head && head.repo ? `<a href="${env.GITHUB_SERVER_URL || "https://github.com"}/${head.repo.full_name}/blob/${head.sha}/${p.split("/").map(encodeURIComponent).join("/")}${line ? "#L" + line : ""}">${name}</a>` : name;
  };
  const something = programs.length > 0 || locks.length > 0;
  const r = report({ programs, locks, from, link, version: quod.run(["--version"]).stdout.trim(), now: event.pull_request ? "this PR" : "now" });
  for (const d of r.errors) {
    const given = d.counterexample && Object.keys(d.counterexample).length ? "\n" + values(d.counterexample) : "";
    command("error", { file: rooted(d.file), line: d.line, endLine: d.endLine, title: "Quodlang" }, (d.fn ? d.fn + ": " : "") + d.message + given);
  }
  const text = r.text.length <= 60000 ? r.text : `### Quodlang: ${r.title}\n\nThe report is too long for a comment: it is in the summary of the run.`;
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, (something ? r.text.slice(0, 900000) : "No Quod program is touched.") + "\n");
  output("changed", r.changing);
  output("errors", r.errors.length);
  console.log(something ? `Quodlang: ${r.title}` : "No Quod program is touched.");
  if (event.pull_request) {
    try { await comment(event, `<!-- quodlang ${folder.replace(/[^\w./ -]/g, "?").replace(/--+/g, "-")} -->`, something ? text : ""); }
    catch (e) {
      if (e.status !== 403 && e.status !== 404) throw e;
      command("notice", { title: "Quodlang" }, "No right to comment on this pull request (it comes from a fork, or the workflow lacks pull-requests: write): the report is in the summary of the run.");
    }
  }
  if (r.errors.length > 0) process.exitCode = 1;
}

if (require.main === module) main().catch(e => { command("error", { title: "Quodlang" }, e.message); process.exitCode = 1; });
module.exports = { plain, code, promises };
