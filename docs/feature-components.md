# Feature components

Ogentic projects use shadcn/ui for the UI foundation and TanStack for application behavior. In this checkout, use the primitives in `apps/ogentic/web/components/ui` and the tokens in `app/globals.css`. Use Aceternity UI for motion and visual elements, following the homepage's palette and respecting reduced motion.

Keep data and actions in the feature that owns them. TanStack utilities manage the relevant client behavior, and shadcn primitives render accessible controls, feedback, and content. In the web app, use TanStack Start file routes and typed Router links. Validate slugs and search parameters at the route boundary. Use server functions for application reads and server routes for HTTP endpoints. Add the TanStack library that the feature uses.

## Base compositions

See the [reusable component ontology](component-ontology-ui-patterns.md) for configuration, ports, actions, and validation when registering these compositions in a project graph.

| Feature component | Design system composition | TanStack behavior |
| --- | --- | --- |
| Dashboard Overview | shadcn Card and Skeleton inside an Aceternity Bento Grid when the overview calls for a richer layout | Query handles metrics and refresh state. Use Charts for a trend that needs a visualization. |
| Data Table | Table, Button, and a clear empty state | Table owns sorting and pagination. Use Query for remote data and Virtual when long collections need it. The [Data Table story](../apps/ogentic/web/stories/data-table.stories.tsx) demonstrates the local-data version. |
| Filter Toolbar | Input, Select, Button, and a visible clear action | Pacer debounces remote search input. Query keys include the applied filters. The feature owns URL state when views need to be shareable. |
| Settings Form | Field, Input, Select, and Button with field-level errors | Form owns values, validation, and submit state. Query mutations handle remote writes when the form submits through a client API. |
| Chart Panel | Card, labelled controls, and a readable data summary | Charts renders the visualization. Query supplies remotely loaded series. Use text labels and a table or summary for the underlying values. |
| Activity List | Scannable rows, visible focus, and loading or empty states | Query manages paged data and Virtual limits rendered rows when the list is long. Pacer can limit repeated load or search events when needed. |
| Command Palette | Command in a Dialog, with a visible trigger | Hotkeys binds the shortcut in the appropriate scope. The palette owns selection through its accessible control. |
| Rich Content | Themed headings, tables, links, and code blocks | Markdown parses supported content and Highlight styles code. Validate the input boundary and preserve accessible text and links. |

## Agent and development tools

- Use `npm exec --no -- tanstack search-docs "sorting" --library table --json` for docs discovery, then match examples to the installed major version. Use the same CLI to inspect add-ons before applying one. The official docs are available directly when CLI search is unavailable. [TanStack CLI reference](https://tanstack.com/cli/latest/docs/cli-reference) · [TanStack libraries](https://tanstack.com/libraries)
- Use `npm exec --no -- intent list --json` to find skills for installed libraries and `npm exec --no -- intent load <package>#<skill>` to read them. The catalog includes the CLI's own discovery and add-on skills. [TanStack Intent](https://tanstack.com/intent/latest/docs/overview)
- Use TanStack Devtools and the relevant library panel in development when debugging runtime state. Use TanStack Config when maintaining a package with a publishing or release workflow. [Devtools](https://tanstack.com/devtools/latest) · [Config](https://tanstack.com/config/latest)
- Consider TanStack Oracles when a feature needs generated, replayable tests for domain invariants. [TanStack Oracles](https://github.com/TanStack/oracles)
