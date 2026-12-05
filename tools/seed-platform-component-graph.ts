import { readFileSync } from "node:fs";
import postgres from "postgres";

const [project, repositoryId, graphPath, ...extra] = process.argv.slice(2);
const slug = /^[a-z0-9]+(-[a-z0-9]+)*$/;
if (extra.length || !project || project.length > 63 || !slug.test(project)
  || !repositoryId || !/^[1-9][0-9]{0,18}$/.test(repositoryId)
  || BigInt(repositoryId) > 9_223_372_036_854_775_807n || !graphPath) {
  throw new Error("Usage: node --experimental-strip-types tools/seed-platform-component-graph.ts PROJECT REPOSITORY_ID GRAPH_JSON");
}

const url = process.env.OGENTIC_COMPONENT_GRAPH_ADMIN_DATABASE_URL;
if (!url) throw new Error("Set OGENTIC_COMPONENT_GRAPH_ADMIN_DATABASE_URL to a database administration connection");

const source = readFileSync(graphPath);
if (source.length > 1_048_576) throw new Error("The graph must be at most 1 MiB");
const input = source.toString("utf8");
const graph: unknown = JSON.parse(input);
if (!graph || typeof graph !== "object" || Array.isArray(graph)) {
  throw new Error("The graph must be a JSON object");
}

if ("gitRevision" in graph && graph.gitRevision && typeof graph.gitRevision === "object"
  && "repositoryId" in graph.gitRevision && String(graph.gitRevision.repositoryId) !== repositoryId) {
  throw new Error("The graph references a different repository");
}

const sql = postgres(url, { max: 1, connect_timeout: 10 });
try {
  const [result] = await sql<{ project_exists: boolean; seeded: boolean }[]>`
    with project as (
      select id from ontology_private.projects
      where slug = ${project} and repository_id = ${repositoryId}::bigint
    ), inserted as (
      insert into component_graph_private.drafts (project_id, graph)
      select id, ${input}::text::jsonb from project
      on conflict (project_id) do nothing
      returning project_id
    )
    select exists (select 1 from project) as project_exists,
           exists (select 1 from inserted) as seeded
  `;
  if (!result?.project_exists) {
    console.error("No existing project matches that slug and linked repository ID.");
    process.exitCode = 1;
  } else if (result.seeded) {
    console.log(`Created the initial component graph draft for ${project}.`);
  } else {
    console.log(`The project ${project} already has a component graph draft.`);
  }
} catch {
  console.error("Could not seed the component graph draft.");
  process.exitCode = 1;
} finally {
  await sql.end();
}
