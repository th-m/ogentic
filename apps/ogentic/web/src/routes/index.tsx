import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { Footer } from "@/components/footer";
import { Homepage } from "@/components/homepage";
import { Navbar } from "@/components/navbar";
import { readDemo, readHomepage } from "@/lib/homepage";
import { readHomepageGraph } from "@/lib/homepage-graph";

type HomepageSearch = { demo?: 1 };

const loadHomepage = createServerFn({ method: "GET" })
  .validator((includeDemo: boolean) => includeDemo === true)
  .handler(async ({ data }) => {
    const [homepage, graph] = await Promise.all([
      readHomepage(data).catch((error) => {
        console.error("Unable to load Ogentic's published homepage", error);
        return null;
      }),
      readHomepageGraph().catch((error) => {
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
  return (
    <>
      <Navbar />
      <main><Homepage homepage={homepage} graph={graph} /></main>
      <Footer demoAvailable={demoAvailable} />
    </>
  );
}
