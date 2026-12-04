# Ogentic

<!-- intent-skills:start -->
## Skill loading

Use the repository’s installed Intent. If it is unavailable, report the missing dependency instead of downloading a replacement.
Before editing files for a substantial task, use the following workflow.

- Run `npm exec --no -- intent list` from the workspace root to see available local skills.
- If a listed skill matches the task, run `npm exec --no -- intent load <package>#<skill>` before changing files.
- Use the loaded `SKILL.md` guidance while making the change.
- When working across packages, run the skill check from the workspace root and prefer the local skill for the package being changed.
- Use the most specific local skill for the task. Load additional skills when the task spans multiple packages or concerns.
<!-- intent-skills:end -->

## Project foundations

- Use shadcn/ui as the UI foundation across Ogentic web projects. Start new React UIs with a shadcn registry configuration and shared semantic tokens. Use the existing Ogentic components and theme in this checkout.
- Use TanStack as the default application utility layer across Ogentic projects. Use the relevant library for client data, forms, tables, large collections, input timing, keyboard shortcuts, and content rendering. Keep routing and rendering in the project's framework.
- Follow the [feature component guide](docs/feature-components.md). Use the local TanStack CLI for documentation and add-on discovery and TanStack Intent for version-matched agent skills.

## Web UI

- Check `apps/ogentic/web/components/ui` for local primitives first, then consult the [shadcn/ui docs](https://ui.shadcn.com/docs) and the Radix examples in the [component catalog](https://ui.shadcn.com/docs/components).
- Use [Aceternity UI](https://ui.aceternity.com/components) for richer interactions, motion, hero treatments, backgrounds, and other visual elements. Use the existing homepage as the reference for Ogentic's blue palette, gradients, and typography. Compose effects around shadcn controls and preserve keyboard access, visible focus, and reduced-motion behavior.
- Use the shared Tailwind semantic tokens in `apps/ogentic/web/app/globals.css` for component colors and radii. Follow the project's Tabler icon convention and use `motion/react` for Motion effects.
- Use the [Ogentic UI skill](.agents/skills/ogentic-ui/SKILL.md) for feature composition, registry lookup, and design system checks.
