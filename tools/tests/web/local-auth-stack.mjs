import { spawnSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

const loopback = "127.0.0.1";
const images = {
  db: "postgres:17.10-bookworm",
  auth: "public.ecr.aws/supabase/gotrue:v2.199.0",
  rest: "public.ecr.aws/supabase/postgrest:v16.6",
};

function docker(args, options = {}) {
  const result = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Docker ${args[0]} failed: ${result.stderr.trim().split("\n").slice(-8).join("\n")}`);
  return result.stdout.trim();
}

async function eventually(name, check, diagnostic) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try { if (await check()) return; } catch { /* Try again during startup. */ }
    await setTimeout(250);
  }
  throw new Error(`${name} did not start${diagnostic ? `\n${diagnostic()}` : ""}`);
}

function jwt(secret, role) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ role, aud: "authenticated", iss: "supabase", exp: Math.floor(Date.now() / 1000) + 60 * 60 })).toString("base64url");
  return `${header}.${payload}.${createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url")}`;
}

export async function localAuthStack({ webOrigin, migrations }) {
  const trustedWeb = new URL(webOrigin);
  if (trustedWeb.protocol !== "https:" || trustedWeb.hostname !== loopback || !trustedWeb.port || webOrigin !== trustedWeb.origin) {
    throw new Error("The Auth fixture requires an explicit loopback HTTPS preview origin");
  }
  const prefix = `ogentic-auth-${randomBytes(5).toString("hex")}`;
  const containers = [];
  const secret = randomBytes(32).toString("hex");
  const databasePassword = randomBytes(16).toString("hex");
  const authPassword = randomBytes(16).toString("hex");
  const publishableKey = `sb_publishable_${randomBytes(24).toString("base64url")}`;
  const serviceKey = `sb_secret_${randomBytes(24).toString("base64url")}`;
  const keys = new Map([[publishableKey, jwt(secret, "anon")], [serviceKey, jwt(secret, "service_role")]]);
  const scrub = (message) => [secret, databasePassword, authPassword, publishableKey, serviceKey, ...keys.values()]
    .reduce((safe, value) => safe.replaceAll(value, "[redacted]"), message);
  const services = new Map();
  let network = false;
  const gateway = createServer((req, res) => {
    const match = /^\/(auth|rest)\/v1(\/.*)$/u.exec(req.url);
    const target = match && services.get(match[1]);
    if (!target) return res.writeHead(404).end();
    const apiToken = keys.get(req.headers.apikey);
    if (!apiToken) return res.writeHead(401).end();
    const authorization = req.headers.authorization;
    const keyToken = authorization?.startsWith("Bearer ") && keys.get(authorization.slice(7));
    const upstream = request({
      hostname: loopback, port: target, path: match[2], method: req.method,
      headers: { ...req.headers, authorization: keyToken ? `Bearer ${keyToken}` : authorization ?? `Bearer ${apiToken}` },
    }, (response) => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on("error", () => res.writeHead(502).end());
    req.pipe(upstream);
  });

  function stop() {
    gateway.closeAllConnections();
    gateway.close();
    for (const container of containers.reverse()) {
      try { docker(["rm", "-f", "-v", container]); } catch { /* An individual container may already be removed. */ }
    }
    if (network) docker(["network", "rm", prefix]);
  }

  function start(name, environment, port) {
    const container = `${prefix}-${name}`;
    const args = ["run", "-d", "--name", container, "--network", prefix, "--network-alias", name];
    if (port) args.push("-p", `${loopback}::${port}`);
    for (const [key, value] of Object.entries(environment)) args.push("-e", `${key}=${value}`);
    containers.push(container);
    docker([...args, images[name]], { timeout: 120_000 });
    if (port) {
      const address = docker(["port", container, `${port}/tcp`]);
      if (!/^127\.0\.0\.1:[0-9]+$/.test(address)) throw new Error(`Expected ${name} on a loopback-only Docker port`);
      services.set(name, Number(address.split(":")[1]));
    }
    return container;
  }

  try {
    docker(["network", "create", prefix]);
    network = true;
    await new Promise((resolve, reject) => {
      gateway.once("error", reject);
      gateway.listen(0, loopback, resolve);
    });
    const origin = `http://${loopback}:${gateway.address().port}`;
    const db = start("db", { POSTGRES_PASSWORD: databasePassword });
    await eventually("local Postgres", () => {
      docker(["exec", db, "pg_isready", "-h", loopback, "-U", "postgres"]);
      return true;
    });
    const runSql = (input, variables = []) => docker([
      "exec", "-i", db, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1",
      ...variables.flatMap((value) => ["-v", value]),
    ], { input });
    runSql(`
      create schema auth;
      create role anon noinherit nologin;
      create role authenticated noinherit nologin;
      create role service_role noinherit nologin bypassrls;
      create role authenticator noinherit login password '${authPassword}';
      grant anon, authenticated, service_role to authenticator;
    `);
    const auth = start("auth", {
      GOTRUE_API_HOST: "0.0.0.0", GOTRUE_API_PORT: "9999", API_EXTERNAL_URL: `${origin}/auth/v1`,
      GOTRUE_SITE_URL: webOrigin, GOTRUE_URI_ALLOW_LIST: `${webOrigin}/auth/confirm`,
      GOTRUE_DB_DRIVER: "postgres", GOTRUE_DB_NAMESPACE: "auth",
      GOTRUE_DB_DATABASE_URL: `postgres://postgres:${databasePassword}@db:5432/postgres?sslmode=disable&search_path=auth,public`,
      GOTRUE_JWT_SECRET: secret, GOTRUE_JWT_EXP: "3600", GOTRUE_JWT_AUD: "authenticated",
      GOTRUE_JWT_ADMIN_ROLES: "service_role", GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated",
      GOTRUE_EXTERNAL_EMAIL_ENABLED: "true", GOTRUE_MAILER_AUTOCONFIRM: "true",
      GOTRUE_SMTP_HOST: loopback, GOTRUE_SMTP_PORT: "1",
    }, 9999);
    await eventually("local Supabase Auth", async () =>
      (await fetch(`http://${loopback}:${services.get("auth")}/health`, { signal: AbortSignal.timeout(2000) })).ok,
    () => docker(["logs", "--tail", "8", auth]));

    runSql(`
      grant usage on schema auth to anon, authenticated, service_role;
      create or replace function auth.uid() returns uuid language sql stable set search_path = ''
      return (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid;
    `);
    for (const file of readdirSync(migrations).filter((file) => /^\d+.*\.sql$/.test(file)).sort()) {
      runSql(readFileSync(join(migrations, file), "utf8"));
    }
    const rest = start("rest", {
      PGRST_DB_URI: `postgres://authenticator:${authPassword}@db:5432/postgres?sslmode=disable`,
      PGRST_DB_ANON_ROLE: "anon", PGRST_DB_SCHEMAS: "public", PGRST_JWT_SECRET: secret,
    }, 3000);
    await eventually("local PostgREST", async () => {
      const reply = await fetch(`${origin}/rest/v1/`, { headers: { apikey: publishableKey }, signal: AbortSignal.timeout(2000) });
      return reply.ok;
    }, () => docker(["logs", "--tail", "8", rest]));
    return { origin, publishableKey, serviceKey, runSql, stop };
  } catch (error) {
    try { stop(); } catch { /* Preserve the service startup failure. */ }
    throw new Error(scrub(error.message));
  }
}
