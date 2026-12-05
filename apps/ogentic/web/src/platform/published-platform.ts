import artifact from "../../platform-components.generated.json";
import { decodeComponentConfiguration } from "../../../../../ontology/projects/ogentic-projects/generated/types.ts";
import { platformRendererSlots, type PlatformRenderer, type PlatformRoute, type PublishedPlatform } from "./components.ts";

const platform = artifact as unknown as PublishedPlatform;

export function publishedRouteDefinition(route: PlatformRoute) {
  const id = platform.routes[route];
  return id ? platform.nodes[id] : undefined;
}

export function publishedTree(route: PlatformRoute) {
  const root = platform.routes[route];
  return root && publishedRouteDefinition(route) ? { root, nodes: platform.nodes, revisionId: platform.revisionId } : null;
}

export function publishedRouteProps(route: PlatformRoute, renderer: PlatformRenderer) {
  const definition = publishedRouteDefinition(route);
  if (definition?.renderer !== renderer || definition.props === undefined) return undefined;
  try {
    return decodeComponentConfiguration(definition.props);
  } catch {
    return undefined;
  }
}

export function canRenderPublishedTree(route: PlatformRoute, supportsRenderer: (renderer: string) => boolean): boolean {
  const tree = publishedTree(route);
  if (!tree) return false;

  const { nodes, root } = tree;
  const visited = new Set<string>();
  function valid(id: string): boolean {
    const node = nodes[id];
    if (!node || !node.slots || visited.has(id) || !Object.hasOwn(platformRendererSlots, node.renderer) || !supportsRenderer(node.renderer)) {
      return false;
    }
    visited.add(id);
    if (node.props !== undefined) {
      try { decodeComponentConfiguration(node.props); }
      catch { return false; }
    }

    const slots: Readonly<Record<string, "one" | "many">> = platformRendererSlots[node.renderer];
    return Object.keys(node.slots).length === Object.keys(slots).length && Object.entries(slots).every(([slot, cardinality]) => {
      const ids = node.slots[slot];
      const children = typeof ids === "string" ? [ids] : ids;
      return !!children?.length && (cardinality === "many" || children.length === 1) && children.every(valid);
    });
  }
  return valid(root);
}
