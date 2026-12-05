import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { Homepage } from "@/components/homepage";
import { readDemo } from "@/lib/homepage";
import { readHomepage } from "@/lib/homepage-response";
import { readHomepageGraph } from "@/lib/homepage-graph";

type HomepageSearch = { demo?: 1 };

const loadHomepage = createServerFn({ method: "GET" })
  .validator((includeDemo: boolean) => includeDemo === true)
  .handler(async ({ data }) => {
    const signal = getRequest().signal;
    const [homepage, graph] = await Promise.all([
      readHomepage(data, signal).catch((error) => {
        console.error("Unable to load Ogentic's published homepage", error);
        return null;
      }),
      readHomepageGraph(signal).catch((error) => {
        console.error("Unable to load the Ogentic project graph", error);
        return null;
      }),
    ]);
    const demoAvailable = homepage?.demoAvailable ?? (await readDemo()) !== null;
    return { homepage, graph, demoAvailable };
  });

export const Route = createFileRoute("/")({
  validateSearch: (search): HomepageSearch => search.demo === 1 ? { demo: 1 } : {},
  loaderDeps: ({ search }) => ({ includeDemo: search.demo === 1 }),
  loader: ({ deps }) => loadHomepage({ data: deps.includeDemo }),
  component: HomepageRoute,
});

function HomepageRoute() {
  const { homepage, graph, demoAvailable } = Route.useLoaderData();
  return <Homepage homepage={homepage} graph={graph} demoAvailable={demoAvailable} />;
}
