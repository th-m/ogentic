import { linkOptions } from "@tanstack/react-router";

linkOptions({ to: "/projects/$projectSlug/ontology", params: { projectSlug: "test-project" } });
linkOptions({ to: "/projects/$projectSlug/components", params: { projectSlug: "test-project" } });
linkOptions({ to: "/", search: { demo: 1 } });

// @ts-expect-error The generated tree has no route at this path.
linkOptions({ to: "/projects/missing-route" });

// @ts-expect-error Ontology navigation requires the project slug.
linkOptions({ to: "/projects/$projectSlug/ontology" });

// @ts-expect-error Component navigation requires the project slug.
linkOptions({ to: "/projects/$projectSlug/components" });

// @ts-expect-error The demo search parameter accepts only 1.
linkOptions({ to: "/", search: { demo: 2 } });
