import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import "@fontsource-variable/manrope";
import "../../app/globals.css";
import { publishedRouteProps, publishedTree } from "../platform/published-platform";
import { renderPublishedRoute } from "../platform/render-published-route";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => {
    const metadata = publishedRouteProps("__root__", "root-document");
    return { meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: typeof metadata?.title === "string" ? metadata.title : "Ogentic" },
      ...(typeof metadata?.description === "string" ? [{ name: "description", content: metadata.description }] : []),
    ] };
  },
  component: Outlet,
  shellComponent: RootDocument,
});

function Document({ children, lang = "en" }: { children: ReactNode; lang?: string }) {
  return (
    <html lang={lang} className="dark scroll-smooth" data-platform-revision={publishedTree("__root__")?.revisionId}>
      <head><HeadContent /></head>
      <body className="bg-background font-sans text-foreground antialiased">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  return renderPublishedRoute("__root__", {
    "root-document": ({ props, slot }) => <Document lang={props?.lang}>{slot("content")}</Document>,
    "route-outlet": () => children,
  }, <Document><p role="alert" className="p-4">Ogentic is temporarily unavailable.</p></Document>);
}
