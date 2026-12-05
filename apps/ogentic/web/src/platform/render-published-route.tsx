import { Fragment, type ReactNode } from "react";
import type { PlatformComponentConfiguration, PlatformRenderer, PlatformRoute } from "./components";
import { canRenderPublishedTree, publishedTree } from "./published-platform";

type RenderContext = { headingAs?: "h3" | "h4" };

type Renderer = (view: {
  props: Readonly<PlatformComponentConfiguration> | undefined;
  context: RenderContext;
  slot: (name: string, context?: RenderContext) => ReactNode;
  allowsAction: (id: string, targetNodeId: string, operationId?: string) => boolean;
}) => ReactNode;

export type PlatformRenderers = Partial<Record<PlatformRenderer, Renderer>>;

const unavailable = <p role="alert" className="p-4">This surface is temporarily unavailable.</p>;

export function renderPublishedRoute(route: PlatformRoute, renderers: PlatformRenderers, fallback: ReactNode = unavailable) {
  const tree = publishedTree(route);
  if (!tree || !canRenderPublishedTree(route, (renderer) => Object.hasOwn(renderers, renderer))) return fallback;
  const definitions = tree.nodes;

  function component(id: string, context: RenderContext): ReactNode {
    const node = definitions[id];
    const render = renderers[node.renderer];
    if (!render) return null;
    return render({
      props: node.props,
      context,
      allowsAction: (actionId, targetNodeId, operationId = actionId) => {
        const binding = node.actions?.[actionId];
        return binding?.targetNodeId === targetNodeId && binding.operationId === operationId;
      },
      slot: (name, childContext = context) => {
        const child = node.slots[name];
        if (!child) return null;
        if (typeof child === "string") return component(child, childContext);
        return child.map((childId) => <Fragment key={childId}>{component(childId, childContext)}</Fragment>);
      },
    });
  }

  return component(tree.root, {});
}
