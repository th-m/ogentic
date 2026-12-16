import { execFileSync } from "node:child_process";
import { sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import postgres from "postgres";

const repository = "th-m/gambit";
const repositoryId = 961238056;
const branch = "main";

class BindingError extends Error {
  readonly _tag = "BindingError";
}

function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new BindingError(message);
}

type Identity = { installationId: string; editorId: string };
type Evidence = {
  repo: { id: number; full_name: string; default_branch: string; archived: boolean };
  base: { name: string; protected: boolean; protection?: {
    required_status_checks?: { contexts?: string[]; checks?: { context: string }[] };
  } };
  installation: {
    id: number; app_id: number; suspended_at: string | null; account?: { login: string };
    permissions?: { contents: string; pull_requests: string; checks: string };
  };
};

function required(key: string) {
  const value = process.env[key];
  requireValue(value && value === value.trim(), `Set ${key} to a confirmed value.`);
  return value;
}

export function validateIdentity({ installationId, editorId }: Identity) {
  requireValue(/^[1-9]\d*$/.test(installationId) && Number.isSafeInteger(Number(installationId)),
    "Expected a numeric GitHub App installation ID.");
  requireValue(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(editorId)
    && !/^(.)\1{7}-\1{4}-4\1{3}-[89ab]\1{3}-\1{12}$/i.test(editorId),
    "Expected an authorized, non-placeholder Supabase Auth UUID.");
}

export function verifyGitHub({ repo, base, installation }: Evidence, appId: string, installationId: string, checks: string[]) {
  requireValue(repo.id === repositoryId && repo.full_name === repository && repo.default_branch === branch && repo.archived === false,
    "Gambit repository identity or default branch mismatch.");
  const required = base.protection?.required_status_checks;
  const contexts = new Set([...(required?.contexts ?? []), ...(required?.checks ?? []).map(({ context }) => context)]);
  requireValue(base.name === branch && base.protected === true && checks.length > 0 &&
    checks.every((check) => check && contexts.has(check)), "Gambit main needs protection and all configured required checks.");
  const permissions = installation.permissions;
  requireValue(String(installation.app_id) === appId && String(installation.id) === installationId &&
    installation.account?.login === "th-m" && installation.suspended_at === null &&
    permissions?.contents === "write" && permissions.pull_requests === "write" && ["read", "write"].includes(permissions.checks),
    "Gambit GitHub App identity, installation status or permissions mismatch.");
}

async function checkGitHub(installationId: string) {
  const appId = required("OGENTIC_ONTOLOGY_GITHUB_APP_ID");
  requireValue(/^[1-9]\d*$/.test(appId), "Expected a numeric GitHub App ID.");
  const key = readFileSync(required("OGENTIC_ONTOLOGY_GITHUB_PRIVATE_KEY_FILE"));
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const payload = encode({ alg: "RS256", typ: "JWT" }) + "." + encode({ iss: appId, iat: now - 60, exp: now + 480 });
  const token = payload + "." + sign("RSA-SHA256", Buffer.from(payload), key).toString("base64url");
  const response = await fetch(`https://api.github.com/repos/${repository}/installation`, {
    headers: { authorization: `Bearer ${token}`, "user-agent": "ogentic-project-binding" },
    redirect: "error", signal: AbortSignal.timeout(10000),
  });
  requireValue(response.ok, `Could not confirm the Gambit GitHub App installation (HTTP ${response.status}).`);
  const read = (path: string) => JSON.parse(execFileSync("gh", ["api", "--hostname", "github.com", `repos/${repository}${path}`],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000 }));
  const checks = ["OGENTIC_ONTOLOGY_REQUIRED_CHECKS", "OGENTIC_COMPONENT_GRAPH_REQUIRED_CHECKS"]
    .flatMap((key) => (process.env[key] ?? "ontology-contracts").split(",").map((name) => name.trim()));
  verifyGitHub({ installation: await response.json(), repo: read(""), base: read("/branches/main") }, appId, installationId, checks);
}

// Never infer the control plane from game credentials or a Supabase CLI link.
export function databaseTarget(apiOrigin: string, connection: string) {
  const ref = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(apiOrigin)?.[1];
  const url = new URL(connection);
  const direct = url.hostname === `db.${ref}.supabase.co`;
  const pooled = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname) && url.username.endsWith(`.${ref}`);
  requireValue(ref && (direct || pooled) && ["postgres:", "postgresql:"].includes(url.protocol) &&
    (!url.port || url.port === "5432") && url.pathname === "/postgres" && url.username && url.password,
    "Use the matching Ogentic Supabase direct or session pooler database URL.");
  return { host: url.hostname, port: 5432, database: "postgres", user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), ssl: { rejectUnauthorized: true }, max: 1, connect_timeout: 10 };
}

export async function bindProject(sql: postgres.Sql, identity: Identity, apply: boolean) {
  validateIdentity(identity);
  const { installationId, editorId } = identity;
  return sql.begin(apply ? "read write" : "isolation level repeatable read read only", async (transaction) => {
    // The locked postgres.js TransactionSql uses Omit, which drops the tagged template signature.
    const tx = transaction as postgres.TransactionSql & (<T extends object[] = postgres.Row[]>(
      template: TemplateStringsArray, ...params: (string | number | postgres.PendingQuery<postgres.Row[]>)[]
    ) => postgres.PendingQuery<T>);
    await tx`set local lock_timeout = '5s'`;
    if (apply) await tx`select pg_advisory_xact_lock(${repositoryId}::bigint)`;
    const [user] = await tx<{ id: string }[]>`
      select id from auth.users where id = ${editorId}::uuid and email_confirmed_at is not null
        and deleted_at is null and is_anonymous is false and (banned_until is null or banned_until <= now())
        ${apply ? tx`for share` : tx``}`;
    requireValue(user, "No active, confirmed Supabase Auth editor matches the supplied UUID.");
    const projects = await tx<Record<string, string>[]>`
      select id, slug, name, repository, repository_id::text, installation_id::text, base_branch
      from ontology_private.projects
      where slug = 'gambit' or lower(repository) = ${repository} or repository_id = ${repositoryId}
      ${apply ? tx`for share` : tx``}`;
    const current = projects[0];
    requireValue(!current || (projects.length === 1 && current.slug === "gambit" && current.name === "Gambit"
      && current.repository === repository && current.repository_id === String(repositoryId)
      && current.installation_id === installationId && current.base_branch === branch),
      "Existing project disagrees with the confirmed Gambit binding. No changes made.");
    if (!current && !apply) return "would-create-project-and-editor";
    const project = current ?? (await tx<{ id: string }[]>`
      insert into ontology_private.projects (slug, name, repository, repository_id, installation_id, base_branch)
      values ('gambit', 'Gambit', ${repository}, ${repositoryId}, ${installationId}::bigint, ${branch})
      returning id`)[0];
    const [member] = await tx<{ role: string }[]>`
      select role from ontology_private.members where project_id = ${project.id} and user_id = ${editorId}
      ${apply ? tx`for share` : tx``}`;
    if (member) {
      requireValue(["editor", "maintainer"].includes(member.role), "Existing member cannot edit. Refusing to change their role.");
      return "already-bound";
    }
    if (!apply) return "would-add-editor";
    await tx`insert into ontology_private.members (project_id, user_id, role) values (${project.id}, ${editorId}, 'editor')`;
    return current ? "added-editor" : "created-project-and-editor";
  });
}

async function run() {
  const args = process.argv.slice(2);
  requireValue(!args.length || (args.length === 1 && args[0] === "--apply"), "Usage: bun tools/bind-gambit.ts [--apply]");
  const identity = { installationId: required("OGENTIC_GAMBIT_INSTALLATION_ID"), editorId: required("OGENTIC_GAMBIT_EDITOR_ID") };
  validateIdentity(identity);
  const target = databaseTarget(required("OGENTIC_SUPABASE_URL"), required("OGENTIC_COMPONENT_GRAPH_ADMIN_DATABASE_URL"));
  await checkGitHub(identity.installationId);
  const sql = postgres(target);
  try {
    return await bindProject(sql, identity, args.length === 1);
  } finally {
    await sql.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await Effect.runPromise(Effect.either(Effect.tryPromise({
    try: run,
    catch: (error) => error instanceof BindingError ? error : new BindingError(
      "Gambit binding failed. Check the GitHub App key, gh session, database credentials, TLS and migrations."),
  })));
  if (result._tag === "Left") {
    console.error(result.left.message);
    process.exitCode = 1;
  } else console.log(JSON.stringify({ project: "gambit", status: result.right }));
}
