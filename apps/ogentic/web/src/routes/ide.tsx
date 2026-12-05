import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { Container } from "@/components/container";
import { LocalIde, localIdeAppOrigin } from "@/components/local-ide";
import { Brand } from "@/components/navbar";
import { publishedRouteProps } from "../platform/published-platform";
import { renderPublishedRoute } from "../platform/render-published-route";

const localIdeAccess = createServerFn({ method: "GET" }).handler(() => {
  const enabled = process.env.NODE_ENV === "development";
  const { hostname } = new URL(getRequest().url);
  return { enabled, redirectToLocalApp: enabled && (hostname === "127.0.0.1" || hostname === "localhost") };
});

export const Route = createFileRoute("/ide")({
  head: () => {
    const metadata = publishedRouteProps("/ide", "ide-page");
    return { meta: [
      ...(typeof metadata?.title === "string" ? [{ title: metadata.title }] : []),
      ...(typeof metadata?.description === "string" ? [{ name: "description", content: metadata.description }] : []),
    ] };
  },
  loader: async ({ location }) => {
    const { enabled, redirectToLocalApp } = await localIdeAccess();
    if (redirectToLocalApp) {
      throw redirect({
        href: `${localIdeAppOrigin}/ide${location.searchStr}`,
        reloadDocument: true,
        statusCode: 307,
      });
    }
    return { enabled };
  },
  component: IdePage,
});

function IdePage() {
  const { enabled } = Route.useLoaderData();
  return renderPublishedRoute("/ide", {
    "ide-page": ({ slot }) => <>{slot("header")}<main><Container className="py-10 md:py-14">{slot("content")}</Container></main></>,
    "ide-header": () => (
      <header className="border-b">
        <Container className="flex min-h-16 flex-wrap items-center justify-between gap-4 py-3">
          <Brand />
          <Link to="/design-system" reloadDocument className="text-sm font-medium text-muted-foreground hover:text-foreground">Design System</Link>
        </Container>
      </header>
    ),
    "ide-intro": () => (
      <div className="mb-7 max-w-2xl">
        <h1 className="font-display text-4xl font-bold tracking-tight md:text-5xl">CloudFormation IDE</h1>
        <p className="mt-3 text-base leading-relaxed text-muted-foreground">
          Edit AWS templates with suggestions and diagnostics, then validate them from the integrated terminal.
        </p>
      </div>
    ),
    "ide-workbench": ({ allowsAction }) => <LocalIde enabled={enabled && allowsAction("launch", "local-ide-gateway")} />,
  });
}
