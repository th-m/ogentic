export const homepageGraphNodeKeys = ["homepage", "data-reader", "database-schema"] as const;
export type HomepageGraphNodeKey = typeof homepageGraphNodeKeys[number];

export type GraphNode = {
  kind: string;
  name: string;
  summary: string;
  facts: Record<string, string>;
  sources: { key: string; label: string; href: string }[];
};

export type HomepageGraph = Record<HomepageGraphNodeKey, GraphNode>;
