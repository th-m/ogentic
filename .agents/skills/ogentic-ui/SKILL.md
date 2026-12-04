---
name: ogentic-ui
description: Build Ogentic web interfaces with shadcn/ui primitives, TanStack application logic, and Aceternity UI effects. Use for feature components, design tokens, Storybook, and UI registry work.
---

# Ogentic UI

1. Use the [feature component guide](../../../docs/feature-components.md) to choose shadcn/ui primitives and the TanStack library that owns the interaction state. Reuse local components and stories. Use [Aceternity UI](https://ui.aceternity.com/components) for effects that fit the existing homepage.
2. Run `npm exec --no -- intent list --json`, then `npm exec --no -- intent load <package>#<skill>` for the installed TanStack library. Use `npm exec --no -- tanstack search-docs "sorting" --library table --json` or the [official TanStack docs](https://tanstack.com/libraries) for examples. Match examples to the installed major version.
3. Use the shadcn MCP server to search and inspect `@shadcn` and `@aceternity`. The terminal equivalents include `npm run shadcn -- docs button` and `npm run shadcn -- search @aceternity --query bento-grid`.
4. Preview a registry item with `npm run shadcn -- add <item> --dry-run`. Review its destination, dependencies, and theme edits. Keep local components and theme customizations when merging, and use `cn` from `@/lib/utils`.
5. Use the shared colors and radii from `app/globals.css`, Tabler icons, and `motion/react` for animation. Compose effects around accessible controls. Check keyboard use, reduced motion, and both Storybook themes.
