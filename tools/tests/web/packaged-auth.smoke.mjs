// Run after building for Bun or packaging for Amplify, with Docker, openssl, and Chromium.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID, X509Certificate } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import ts from "typescript";
import { localAuthStack } from "./local-auth-stack.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const loopback = "127.0.0.1";
const args = process.argv.slice(2);
const useBun = args[0] === "--bun";
const webImage = process.env.OGENTIC_TEST_WEB_IMAGE;
const [bundlePath, ...extra] = useBun ? args.slice(1) : args;
assert.equal(extra.length, 0, "Pass at most one local artifact directory");
assert.ok(!webImage || (useBun && !bundlePath), "Use OGENTIC_TEST_WEB_IMAGE with --bun and no local artifact directory");
assert.ok(!webImage || ["darwin", "linux"].includes(process.platform), "The image smoke requires Docker on macOS or Linux");
const bundle = resolve(root, bundlePath ?? (useBun ? "apps/ogentic/web" : "apps/ogentic/web/.amplify"));
const compute = join(bundle, "compute", "default");
if (useBun && !webImage) {
  assert.ok(existsSync(join(bundle, "server.mjs")) && existsSync(join(bundle, "dist/server/server.js")),
    "Build the Bun app before running this smoke test");
} else if (!useBun) {
  const manifest = JSON.parse(readFileSync(join(bundle, "deployment-manifest.json"), "utf8"));
  assert.equal(manifest.compute?.default?.directory, "compute/default", "Expected an Ogentic Amplify compute package");
  assert.equal(manifest.compute.default.entrypoint, "index.js", "Expected the packaged compute launcher");
  assert.equal(manifest.staticAssets, "static");
  assert.ok(existsSync(join(compute, "index.js")), "Package the preview before running this smoke test");
}

const directory = mkdtempSync(join(tmpdir(), "ogentic-packaged-auth-"));
const projectId = `ogentic-auth-${randomUUID().slice(0, 8)}`;
const fixtureSlug = "packaged-smoke";
const hiddenSlug = "packaged-hidden";
const browserCommand = process.env.OGENTIC_TEST_BROWSER ?? "chromium";
const fullSupabase = process.env.OGENTIC_TEST_FULL_SUPABASE === "1";
const cliEnv = { ...process.env, SUPABASE_TELEMETRY_DISABLED: "true" };
delete cliEnv.SUPABASE_ACCESS_TOKEN;
delete cliEnv.SUPABASE_DB_PASSWORD;
delete cliEnv.SUPABASE_PROJECT_ID;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = result.stderr.trim().split("\n").slice(-12).join("\n");
    throw new Error(`${command} exited with ${result.signal ?? result.status}${details ? `\n${details}` : ""}`);
  }
  return result.stdout;
}

function supabase(args, options = {}) {
  return run("npm", ["exec", "--yes", "--package=supabase@3.5.0", "--", "supabase", ...args,
    "--workdir", directory], { cwd: directory, env: cliEnv, ...options });
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, loopback, resolve);
  });
  return server.address().port;
}

async function port() {
  const server = createServer();
  const number = await listen(server);
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return number;
}

function loopbackUrl(value, protocol) {
  const url = new URL(value);
  assert.ok([loopback, "localhost", "[::1]"].includes(url.hostname), "Expected a loopback-only service");
  assert.equal(url.protocol, protocol, "Unexpected test service protocol");
  assert.ok(url.port && !url.username && !url.password, "Expected a dedicated local service port");
  return url;
}

async function configureSupabase(webOrigin) {
  supabase(["init", "--yes", "--agent", "no"]);
  const configPath = join(directory, "supabase", "config.jsonc");
  const { config, error } = ts.parseConfigFileTextToJson(configPath, readFileSync(configPath, "utf8"));
  assert.ok(config && !error, "Could not parse disposable Supabase configuration");
  config.project_id = projectId;
  const ports = new Set();
  for (const [section, key] of [[config.api, "port"], [config.db, "port"], [config.db, "shadow_port"]]) {
    let number = await port();
    while (ports.has(number)) number = await port();
    section[key] = number;
    ports.add(number);
  }
  config.auth.site_url = webOrigin;
  config.auth.additional_redirect_urls = [`${webOrigin}/auth/confirm`];
  if (config.db.seed) config.db.seed.enabled = false;
  writeFileSync(configPath, JSON.stringify(config));
  cpSync(join(root, "supabase/migrations"), join(directory, "supabase/migrations"), { recursive: true });
}

async function waitFor(label, check, child) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.failed)) throw new Error(`${label} stopped during startup`);
    try {
      const ready = await check();
      if (ready) return ready;
    } catch { /* Retry while the local service starts. */ }
    await setTimeout(150);
  }
  throw new Error(`${label} did not become ready`);
}

function start(command, args, options = {}) {
  const child = spawn(command, args, { stdio: "ignore", ...options });
  child.once("error", () => { child.failed = true; });
  return child;
}

function proxy(portNumber, req, res) {
  const upstream = request({
    hostname: loopback,
    port: portNumber,
    method: req.method,
    path: req.url,
    headers: { ...req.headers, "x-forwarded-host": req.headers.host, "x-forwarded-proto": "https" },
  }, (response) => {
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  upstream.on("error", () => res.writeHead(502).end());
  req.pipe(upstream);
}

function staticAsset(req, res) {
  if (req.method !== "GET" || !/^\/assets\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(req.url)) return false;
  const path = join(bundle, "static", req.url);
  if (!existsSync(path)) return false;
  const contentType = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "application/octet-stream";
  res.writeHead(200, { "content-type": contentType }).end(readFileSync(path));
  return true;
}

async function openDevTools(child, profile) {
  const url = await waitFor("Chromium DevTools", async () => {
    const [debugPort] = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n");
    if (!/^\d+$/.test(debugPort)) return null;
    const response = await fetch(`http://${loopback}:${debugPort}/json/list`, { signal: AbortSignal.timeout(1500) });
    const tabs = await response.json();
    return tabs.find((tab) => tab.type === "page")?.webSocketDebuggerUrl;
  }, child);
  const socket = new WebSocket(loopbackUrl(url, "ws:"));
  await new Promise((resolve, reject) => {
    const timeout = globalThis.setTimeout(() => reject(new Error("Could not connect to local Chromium")), 5000);
    socket.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("Local Chromium connection failed")); }, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const { id, error, result } = JSON.parse(data);
    pending.get(id)?.(error, result);
  });
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = globalThis.setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Chromium ${method} timed out`));
      }, 15_000);
      pending.set(id, (error, result) => {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(new Error(`Chromium ${method} failed`));
        else resolve(result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return { call, close: () => socket.close() };
}

async function evaluate(devTools, fn, argument) {
  const expression = `(${fn.toString()})(${JSON.stringify(argument)})`;
  const response = await devTools.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (response.exceptionDetails) throw new Error("The packaged page could not run its browser smoke check");
  return response.result.value;
}

let stackStarted = false;
let localStack;
let preview;
let previewContainer;
let chromium;
let devTools;
let https;
try {
  const certFile = join(directory, "cert.pem");
  const keyFile = join(directory, "key.pem");
  run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-addext", `subjectAltName=IP:${loopback}`, "-out", certFile, "-keyout", keyFile]);
  const cert = readFileSync(certFile);
  const pin = createHash("sha256").update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" })).digest("base64");
  const previewPort = await port();
  https = createHttpsServer({ cert, key: readFileSync(keyFile) }, (req, res) => {
    if (useBun || !staticAsset(req, res)) proxy(previewPort, req, res);
  });
  const origin = `https://${loopback}:${await listen(https)}`;

  console.log("Starting disposable Supabase Auth and PostgREST with project migrations");
  if (fullSupabase) {
    await configureSupabase(origin);
    stackStarted = true;
    supabase(["start", "--exclude", "realtime,storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor"], { timeout: 8 * 60_000 });
    const status = JSON.parse(supabase(["status", "-o", "json"]));
    localStack = {
      origin: loopbackUrl(status.API_URL, "http:").origin,
      publishableKey: status.PUBLISHABLE_KEY,
      serviceKey: status.SECRET_KEY,
      runSql: (input, variables) => run("docker", ["exec", "-i", `supabase_db_${projectId}`, "psql", "-U", "postgres", "-d", "postgres",
        "-v", "ON_ERROR_STOP=1", ...variables.flatMap((value) => ["-v", value])], { input }),
    };
  } else {
    localStack = await localAuthStack({ webOrigin: origin, migrations: join(root, "supabase/migrations") });
  }
  const supabaseOrigin = loopbackUrl(localStack.origin, "http:").origin;
  assert.ok(localStack.publishableKey?.startsWith("sb_publishable_"), "Expected the disposable Supabase publishable key");
  assert.ok(localStack.serviceKey?.startsWith("sb_secret_"), "Expected the disposable Supabase admin key");
  const admin = createClient(supabaseOrigin, localStack.serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data: link, error } = await admin.auth.admin.generateLink({
    type: "magiclink", email: `packaged-${randomUUID()}@example.com`, options: { redirectTo: `${origin}/auth/confirm` },
  });
  assert.ok(!error && link?.properties?.hashed_token, "Local Auth did not issue a disposable magic link");
  assert.match(link.user.id, /^[a-f0-9-]{36}$/);
  localStack.runSql(`
    insert into ontology_private.projects (slug, name, repository, repository_id, installation_id, base_branch)
    values ('${fixtureSlug}', 'Packaged preview smoke', 'fixture/local', 1, 1, 'main'),
           ('${hiddenSlug}', 'Hidden fixture', 'fixture/hidden', 2, 1, 'main');
    insert into ontology_private.members (project_id, user_id, role)
    select id, :'fixture_user', 'editor' from ontology_private.projects where slug = '${fixtureSlug}';
  `, [`fixture_user=${link.user.id}`]);

  const previewEnv = {
    NODE_ENV: "production",
    OGENTIC_WEB_ORIGIN: origin,
    OGENTIC_SUPABASE_URL: supabaseOrigin,
    OGENTIC_SUPABASE_PUBLISHABLE_KEY: localStack.publishableKey,
  };
  if (webImage) {
    const image = run("docker", ["image", "inspect", "--format", "{{.Id}}", "--", webImage]).trim();
    assert.match(image, /^sha256:[a-f0-9]{64}$/, "Expected a local Docker image ID");
    const hostNetwork = process.platform === "linux";
    const network = hostNetwork ? ["--network", "host"] : ["--publish", `${loopback}:${previewPort}:4173`];
    const serverSupabase = new URL(supabaseOrigin);
    if (!hostNetwork) serverSupabase.hostname = "host.docker.internal";
    const containerEnv = {
      ...previewEnv,
      OGENTIC_SUPABASE_URL: serverSupabase.origin,
      HOST: hostNetwork ? loopback : "0.0.0.0",
      PORT: hostNetwork ? String(previewPort) : "4173",
    };
    previewContainer = `ogentic-web-smoke-${randomUUID()}`;
    run("docker", ["run", "--detach", "--pull=never", "--name", previewContainer, ...network,
      ...Object.keys(containerEnv).flatMap((name) => ["--env", name]), image], {
      env: { ...process.env, ...containerEnv }, timeout: 30_000,
    });
  } else {
    const previewArgs = useBun
      ? ["--no-env-file", "--no-install", join(bundle, "server.mjs"), join(bundle, "dist/client")]
      : [join(compute, "index.js")];
    preview = start(useBun ? "bun" : process.execPath, previewArgs, {
      cwd: useBun ? bundle : compute,
      env: {
        PATH: process.env.PATH,
        ...previewEnv,
        ...(useBun ? { HOST: loopback, PORT: String(previewPort) } : { AWS_LAMBDA_HTTP_ENDPOINT: `${loopback}:${previewPort}` }),
      },
    });
  }
  await waitFor("packaged preview API", async () => {
    const response = await fetch(`http://${loopback}:${previewPort}/v1/projects`, { signal: AbortSignal.timeout(1500) });
    return response.status === 401;
  }, preview);

  if (useBun) {
    const previewOrigin = `http://${loopback}:${previewPort}`;
    const get = (path, method = "GET") => fetch(new URL(path, previewOrigin), { method, signal: AbortSignal.timeout(5000) });
    const health = await get("/healthz");
    assert.equal(health.status, 200);
    assert.equal(health.headers.get("cache-control"), "no-store");
    assert.deepEqual(await health.json(), { status: "ok", runtime: "bun" });
    const healthHead = await get("/healthz", "HEAD");
    assert.equal(healthHead.status, 200);
    assert.equal(await healthHead.text(), "");

    const page = await get("/projects/sign-in");
    assert.equal(page.status, 200);
    const assetPath = (await page.text()).match(/(?:href|src)="(\/assets\/[^"]+)"/)?.[1];
    assert.ok(assetPath, "Expected a compiled asset from the sign-in page");
    for (const method of ["GET", "HEAD"]) {
      const asset = await get(assetPath, method);
      assert.equal(asset.status, 200);
      assert.equal(asset.headers.get("cache-control"), "public, max-age=31536000, immutable");
      const data = await asset.arrayBuffer();
      assert.equal(data.byteLength > 0, method === "GET");
    }
    const catalog = await get("/design-system/catalog/index.html");
    assert.equal(catalog.status, 200);
    assert.match(catalog.headers.get("content-type"), /^text\/html/);
    assert.doesNotMatch(catalog.headers.get("cache-control") ?? "", /immutable/);
    await catalog.body?.cancel();
  }

  const profile = join(directory, "chromium");
  chromium = start(browserCommand, [
    "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking", "--no-first-run",
    "--no-proxy-server", `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${loopback}`, `--user-data-dir=${profile}`,
    `--remote-debugging-address=${loopback}`, "--remote-debugging-port=0", `--ignore-certificate-errors-spki-list=${pin}`,
    "about:blank",
  ]);
  devTools = await openDevTools(chromium, profile);
  await devTools.call("Page.enable");
  const surface = `/projects/${fixtureSlug}/components`;
  await devTools.call("Page.navigate", { url: `${origin}${surface}` });
  await waitFor("anonymous sign-in redirect", () => evaluate(devTools,
    (origin) => location.origin === origin && location.pathname === "/projects/sign-in" &&
      document.readyState === "complete" && !!document.querySelector('input[type="email"]'), origin), chromium);

  const confirmation = new URL("/auth/confirm", origin);
  confirmation.searchParams.set("token_hash", link.properties.hashed_token);
  confirmation.searchParams.set("type", "email");
  confirmation.searchParams.set("next", surface);
  await devTools.call("Page.navigate", { url: confirmation.href });
  await waitFor("authenticated component page", () => evaluate(devTools,
    ({ origin, surface }) => location.origin === origin && location.pathname === surface && document.readyState === "complete" &&
      document.querySelector("h1")?.textContent.includes("Packaged preview smoke") && !!document.getElementById("component-graph-draft"), { origin, surface }), chromium);
  const session = await devTools.call("Network.getCookies", { urls: [origin] });
  const authCookies = session.cookies.filter(({ name }) => /^sb-.*-auth-token(?:\.\d+)?$/.test(name));
  assert.ok(authCookies.length > 0 && authCookies.every((cookie) => cookie.httpOnly && cookie.secure && cookie.sameSite === "Lax"),
    "Supabase session cookies should be Secure, HttpOnly, and SameSite=Lax");

  const result = await evaluate(devTools, async ({ fixtureSlug, hiddenSlug }) => {
    const resource = `/v1/projects/${fixtureSlug}`;
    const list = await fetch("/v1/projects");
    const { projects } = await list.json();
    const hidden = await fetch(`/v1/projects/${hiddenSlug}/componentGraph`);
    const ontology = await fetch(`${resource}/ontology`);
    const graph = await fetch(`${resource}/componentGraph`);
    const baseline = await graph.json();
    const save = () => fetch(`${resource}/componentGraph/draft?updateMask=graph`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: baseline.draft.name, etag: baseline.draft.etag, graph: { nodes: [] } }),
    });
    const saved = await save();
    const savedDraft = await saved.json();
    const stale = await save();
    return {
      projects: projects.map(({ slug }) => slug), hidden: hidden.status, ontology: ontology.status,
      graph: graph.status, graphRole: baseline.role, saved: saved.status, version: savedDraft.version,
      stale: stale.status, staleCode: (await stale.json()).error.status,
    };
  }, { fixtureSlug, hiddenSlug });
  assert.deepEqual(result, {
    projects: [fixtureSlug], hidden: 404, ontology: 200, graph: 200, graphRole: "editor", saved: 200,
    version: 1, stale: 409, staleCode: "ABORTED",
  });
  const artifact = useBun ? (webImage ? "Bun web image" : "Bun web app") : "Amplify reference";
  console.log(`${artifact} passed real Supabase sign-in, secure session, project isolation, and authenticated draft update`);
} finally {
  devTools?.close();
  chromium?.kill();
  preview?.kill();
  if (previewContainer) {
    const removed = spawnSync("docker", ["container", "rm", "--force", previewContainer], { encoding: "utf8", timeout: 30_000 });
    if (removed.error || (removed.status !== 0 && !removed.stderr?.includes("No such container"))) {
      console.error(`Could not remove the disposable container ${previewContainer}`);
      process.exitCode = 1;
    }
  }
  https?.closeAllConnections();
  https?.close();
  if (localStack?.stop) {
    try { localStack.stop(); }
    catch (error) { console.error(`Could not stop the disposable Auth stack: ${error.message}`); process.exitCode = 1; }
  }
  let keepCliState = false;
  if (stackStarted) {
    try { supabase(["stop", "--no-backup"], { timeout: 30_000 }); }
    catch (error) {
      keepCliState = true;
      console.error(`Could not stop disposable project ${projectId} in ${directory}: ${error.message}`);
      process.exitCode = 1;
    }
  }
  if (!keepCliState) rmSync(directory, { recursive: true, force: true });
}
