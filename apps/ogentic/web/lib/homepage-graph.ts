import type { GraphNode, HomepageGraph } from "@contracts/domains/projects/graph";
import { homepageTables } from "@/app-spec";
import platform from "@/platform-components.generated.json";
import { readTable } from "./homepage";

type RepositoryRow = { owner: string; name: string };

type SourceRow = {
  source_key: string;
  label: string;
  path: string;
  commit_sha: string;
  line_start: number | null;
  line_end: number | null;
};

type NodeRow = Omit<GraphNode, "sources"> & { node_key: string; sources: SourceRow[] };
type ProjectRow = { repository: RepositoryRow | null; nodes: NodeRow[] };

function toGraphNode({ kind, name, summary, facts, sources }: NodeRow, repository: RepositoryRow): GraphNode {
  return {
    kind,
    name,
    summary,
    facts,
    sources: sources.map((source) => {
      const path = [repository.owner, repository.name, "blob", source.commit_sha, ...source.path.split("/")]
        .map(encodeURIComponent)
        .join("/");
      let anchor = "";
      if (source.line_start !== null && source.line_end !== null) {
        anchor = source.line_start === source.line_end
          ? `#L${source.line_start}`
          : `#L${source.line_start}-L${source.line_end}`;
      }
      return { key: source.source_key, label: source.label, href: `https://github.com/${path}${anchor}` };
    }),
  };
}

export async function readHomepageGraph(signal?: AbortSignal): Promise<HomepageGraph | null> {
  const { publicHomepageGraph } = platform as { publicHomepageGraph?: HomepageGraph };
  if (publicHomepageGraph) return publicHomepageGraph;

  const [project] = await readTable<ProjectRow>(homepageTables.projects, {
    select: [
      `repository:${homepageTables.repositories}(owner,name)`,
      `nodes:${homepageTables.nodes}(node_key,kind,name,summary,facts,` +
        `sources:${homepageTables.sources}(source_key,label,path,commit_sha,line_start,line_end))`,
    ].join(","),
    slug: "eq.ogentic-homepage",
    "nodes.sources.order": "source_key",
  }, undefined, signal);

  if (!project?.repository) return null;

  const homepage = project.nodes.find((node) => node.node_key === "homepage");
  const reader = project.nodes.find((node) => node.node_key === "data-reader");
  const schema = project.nodes.find((node) => node.node_key === "database-schema");
  if (!homepage || !reader || !schema) return null;

  return {
    homepage: toGraphNode(homepage, project.repository),
    "data-reader": toGraphNode(reader, project.repository),
    "database-schema": toGraphNode(schema, project.repository),
  };
}
