// @ts-nocheck -- throwaway e2e proof
import * as CP from "node:child_process"; import * as FS from "node:fs"; import * as P from "node:path"; import { DatabaseSync } from "node:sqlite"; import { it } from "vite-plus/test";
import { out, sleep } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts";
const L = D.LABEL;
const GROUP = { cut: ["refused", "stopped", "reset"], net: ["dns", "unreach"], quote: ["gateway", "quote502"], flaky: ["flaky", "bare", "bareio", "gateway"], stall: ["s503", "sreset"] }[L.split("-")[1]];
const ALL = { refused: ["127.0.0.1", 9411], reset: ["127.0.0.1", 9412], dns: ["harbor-dns.standin.test", 9413, "127.0.0.1"], unreach: ["10.77.0.14", 9414], gateway: ["127.0.0.1", 9415], quote502: ["127.0.0.1", 9416], stopped: ["127.0.0.1", 9417], flaky: ["127.0.0.1", 9418], bare: ["127.0.0.1", 9419], bareio: ["127.0.0.1", 9420], s503: ["127.0.0.1", 9421], sreset: ["127.0.0.1", 9422] };
const MODES = Object.fromEntries(GROUP.map((m) => [m, ALL[m]]));
it("first codex retries", async () => {
  D.os(); const root = D.tmp("cdx"), proj = D.gitRepo(P.join(root, "harbor"));
  const get = async (url, name) => { const d = P.join(root, name), t = d + ".tgz"; FS.mkdirSync(d); FS.writeFileSync(t, Buffer.from(await (await fetch(url)).arrayBuffer())); D.sh("tar", ["-xzf", t, "-C", d]); return d; };
  const cd = await get("https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-darwin-arm64.tgz", "codex"); const real = P.join(cd, FS.readdirSync(cd, { recursive: true }).map(String).find((f) => P.basename(f) === "codex" && FS.statSync(P.join(cd, f)).isFile())); out(`${L} ${D.sh(real, ["--version"]).trim()}`);
  const wsdir = P.join(await get("https://registry.npmjs.org/ws/-/ws-8.18.0.tgz", "ws"), "package");
  const pi = {}, sims = [], dir = {};
  for (const [m, [host, port, ip]] of Object.entries(MODES)) { const h = (dir[m] = P.join(root, "home-" + m)); FS.mkdirSync(h);
    FS.writeFileSync(P.join(h, "config.toml"), `model = "gpt-6-luna"\nmodel_provider = "standin"\n[model_providers.standin]\nname = "standin"\nbase_url = "http://${host}:${port}/v1"\nwire_api = "responses"\nsupports_websockets = true\nexperimental_bearer_token = "dummy"\n${m === "stopped" ? "request_max_retries = 1\nstream_max_retries = 1\n" : /^s(503|reset)$/.test(m) ? "stream_max_retries = 100\n" : ""}`);
    const lf = FS.openSync(P.join(h, "sim.log"), "a"); sims.push(CP.spawn(process.execPath, [P.join(import.meta.dirname, "e2eSim.mjs"), m, host, ip ?? host, String(port), h, wsdir], { stdio: ["ignore", lf, lf] }));
    pi["codex_" + m] = { driver: "codex", displayName: "Codex " + m, enabled: true, config: { enabled: true, binaryPath: real, homePath: h } }; }
  D.build(L); const a = await D.launch(root, { automaticGitFetchInterval: 0, defaultModelSelection: { instanceId: "codex_" + GROUP[0], model: "gpt-6-luna" }, providerInstances: pi }); const { page } = a;
  try {
    await a.onboarded(); page.setDefaultTimeout(15_000); await page.emulateMedia({ colorScheme: "light" }); D.addProject(a.home, proj);
    const db = (q, ...x) => { const d = new DatabaseSync(P.join(a.home, "userdata/statev2.sqlite"), { readOnly: true }); try { return d.prepare(q).all(...x); } finally { d.close(); } };
    await page.evaluate(() => { window.__seen = []; let last = ""; setInterval(() => { const l = document.body.innerText.split("\n").map((s) => s.trim()).filter((s) => /^(Retrying provider|Network error|Provider error|Provider recovered)/.test(s)).join(" | "); if (l !== last) { last = l; window.__seen.push([Date.now(), l || "-"]); } }, 60); });
    if (GROUP[0] === "s503") { const T = {}, seen = {}, ids = {}, body = () => page.evaluate(() => document.body.innerText);
      const items = (id) => db("select payload_json p from orchestration_v2_projection_turn_items where thread_id=?", id).map((r) => JSON.parse(r.p)).filter((x) => x.type === "error");
      const status = (id) => db("select status s from orchestration_v2_projection_runs where thread_id=? order by ordinal", id).at(-1)?.s;
      const labels = async () => (await body()).split("\n").map((s) => s.trim()).filter((s) => /^(Retrying provider|Network error|Provider error|Provider recovered)/.test(s)).join(" | ");
      for (const m of GROUP) await D.part(page, m + "-start", async () => { ids[m] = await D.thread(a.home, proj, "Write a story about the harbor bell", "Codex " + m, "codex_" + m, "gpt-6-luna"); await a.go(`#/${a.environmentId}/${ids[m]}`); await D.until(async () => /The harbor bell/.test((await body()).replace(/Write a story about the harbor bell/g, "")), 60_000, "reply starts"); T[m] = Date.now(); seen[m] = new Set(); FS.writeFileSync(P.join(dir[m], "cut"), ""); });
      const live = GROUP.filter((m) => T[m]), mid = new Set(), t0 = Date.now(), done = new Set();
      while (done.size < live.length && Date.now() - t0 < 14 * 60_000) { for (const m of live) { const at = ((Date.now() - T[m]) / 1000).toFixed(0);
          for (const x of items(ids[m])) { const k = JSON.stringify([x.status, x.failure?.message, x.failure?.class, x.failure?.code, x.failure?.retryable]); if (!seen[m].has(k)) { seen[m].add(k); out(`${L} ${m} +${at} DB attempt ${x.retry?.attempt} ${k.slice(0, 500)}`); } }
          if (!mid.has(m) && +at > 60) { mid.add(m); await a.go(`#/${a.environmentId}/${ids[m]}`); await sleep(1500); out(`${L} ${m} +${at} SCREEN ${await labels()}`); await D.shot(page, m + "-retry"); }
          if (!done.has(m) && !/running|queued|starting|pending|waiting/.test(status(ids[m]) ?? "running")) { done.add(m); out(`${L} ${m} STOPPED BY ITSELF run ${status(ids[m])} after ${at} s`); } } await sleep(500); }
      for (const m of live) await D.part(page, m + "-end", async () => { await a.go(`#/${a.environmentId}/${ids[m]}`); await sleep(2500); out(`${L} ${m} END run ${status(ids[m])} SCREEN ${await labels()}`); out(`${L} ${m} END FAILURE ${JSON.stringify(items(ids[m]).at(-1)?.failure).slice(0, 600)}`); await D.shot(page, m + "-end");
        FS.writeFileSync(P.join(dir[m], "back"), ""); await sleep(1500); const r = D.deskCli(a.home, ["thread", "send", ids[m], "Try the harbor story again"]); if (r.status) out(`${L} ${m} send ${(r.stdout + r.stderr).slice(-300)}`);
        const ok = await D.until(async () => /boats came home/.test(await body()), 60_000); out(`${L} ${m} NEXT MESSAGE answered ${!!ok} run ${status(ids[m])}`); await D.shot(page, m + "-next"); });
    } else for (const m of Object.keys(MODES)) await D.part(page, m, async () => {
      const id = await D.thread(a.home, proj, "Write a story about the harbor bell", "Codex " + m, "codex_" + m, "gpt-6-luna"); await a.go(`#/${a.environmentId}/${id}`);
      if (!/^(gateway|bare)/.test(m)) await D.until(async () => /The harbor bell The|The harbor bell/.test(await page.evaluate(() => document.body.innerText.replace(/Write a story about the harbor bell/g, ""))), 60_000, "reply starts");
      await page.evaluate(() => { window.__seen.length = 0; }); const t = Date.now(); FS.writeFileSync(P.join(dir[m], "cut"), "");
      const rows = () => db("select payload_json p from orchestration_v2_projection_turn_items where thread_id=?", id).map((r) => JSON.parse(r.p)).filter((x) => x.type === "error").map((x) => JSON.stringify([x.status, x.retry?.attempt, x.failure?.message, x.failure?.class, x.failure?.code]));
      const run = () => db("select status s from orchestration_v2_projection_runs where thread_id=? order by ordinal", id).at(-1)?.s; const texts = new Set(); let shot = false, healed = false;
      const healAt = { refused: 5000, reset: 16_000, dns: 16_000, unreach: 16_000, flaky: 16_000 }[m] ?? Infinity;
      while (Date.now() - t < 100_000) { for (const r of rows()) if (!texts.has(r)) { texts.add(r); out(`${L} ${m} +${((Date.now() - t) / 1000).toFixed(1)} DB ${r.slice(0, 600)}`); }
        if (!healed && Date.now() - t > healAt) { healed = true; FS.writeFileSync(P.join(dir[m], "back"), ""); }
        if (!shot && /\([2-5]\/\d\)/.test(await page.evaluate(() => window.__seen.at(-1)?.[1] ?? ""))) { shot = true; await D.shot(page, m + "-retry"); }
        if (!/running|queued|starting|pending|waiting/.test(run() ?? "running")) break; await sleep(100); }
      await sleep(1500); out(`${L} ${m} run ${run()} after ${((Date.now() - t) / 1000).toFixed(1)} s, story finished ${/boats came home/.test(await page.evaluate(() => document.body.innerText))}`);
      for (const [w, l] of await page.evaluate(() => window.__seen)) out(`${L} ${m} +${((w - t) / 1000).toFixed(1)} SCREEN ${l.slice(0, 300)}`);
      await D.shot(page, m + "-end");
    });
  } finally { for (const s of sims) s.kill(); for (const m of Object.keys(MODES)) for (const l of FS.readFileSync(P.join(dir[m], "sim.log"), "utf8").trim().split("\n").slice(0, 45)) out(`${L} sim ${m} ${l.slice(0, 260)}`); await a.close(); }
  out("DONE");
}, 25 * 60_000);
