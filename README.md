# Ogentic

Ogentic is an AI harness and development factory. Its UI is being built so users can make foundational project decisions, such as what an application must do, where it runs, and which data its components exchange. Ogentic records those decisions as versioned, validated constraints that the AI harness can build and verify against.

The project graph represents those decisions as typed nodes and relationships. The current homepage demonstrates graph inspection using its own frontend, data reader, and Supabase schema. A future integration with the AWS Threads custom harness tool will use the same contracts to define and manage other projects.

## Getting started

Install Bun at the version in [`.bun-version`](.bun-version). Run `npm ci --include=dev` with Node.js 22.12 or newer, then `npm run dev`. TanStack Start serves the app at `http://127.0.0.1:4173`. Use `npm run build` and `npm start` to serve the production build with Bun. [Runtime and AWS preview](docs/bun-runtime.md)

Run `npm run test:web` after building to verify route behavior against the SSR bundle.

## Harness contracts

Versioned Protobuf files define the shared node, relationship, and data-transfer contracts for TypeScript and Rust. Protovalidate checks message constraints. The graph validator checks relationships and input/output compatibility, and Effect runs the TypeScript validation and data-transfer workflow. See the [harness graph guide](docs/harness-graph.md) for generation, verification, and the schema storage and harness integration to-dos.

## Design System

Open `/design-system` from the homepage to browse the public catalog. Use `npm run storybook` to develop stories with live reload on port 6006. Add stories under `apps/ogentic/web/stories` and configure controls in each story’s Storybook metadata. The web build includes the static catalog automatically.

Use shadcn/ui as the UI foundation and TanStack as the application utility layer across Ogentic projects. Use Aceternity UI for interactive and visual elements that build on the existing homepage theme. See the [feature component guide](docs/feature-components.md) for compositions and the Data Table reference. [shadcn/ui docs](https://ui.shadcn.com/docs) · [Aceternity UI components](https://ui.aceternity.com/components) · [TanStack libraries](https://tanstack.com/libraries)

After `npm ci`, open the checkout root in Codex, Claude Code, or Grok Build. Trust the checkout and enable the project's `shadcn` MCP server if prompted. It searches both public registries. Run the equivalent CLI commands from the checkout root. The launcher targets the web workspace, and component dependencies use the root npm lockfile.

```sh
npm run shadcn -- docs dialog
npm run shadcn -- search @aceternity --query bento-grid
npm run shadcn -- add @aceternity/bento-grid --dry-run
npm exec --no -- tanstack libraries --json
npm exec --no -- intent list --json
npm run check:tanstack-skills
```

Use TanStack CLI for library, documentation, and add-on discovery. TanStack Intent loads skills shipped with the installed libraries. The shared agent instructions describe how to use both tools. [TanStack CLI](https://tanstack.com/cli/latest) · [TanStack Intent](https://tanstack.com/intent/latest)

Use the pinned Bun version, the root npm install, and the skill check in Codex Cloud. Add the commands to the environment's Install script, then publish the environment. Rebuild and republish after lockfile changes so new tasks start with the updated packages. [Codex Cloud environments](https://learn.chatgpt.com/docs/environments/cloud-environments)

```sh
npm ci --include=dev
npm run check:tanstack-skills
```

## App API components

Use an app specification to describe Supabase PostgREST tables or AWS API Gateway HTTP API routes and targets. Run `npm run check:app-specs` to validate the declarations. [App API component guide](docs/app-api-components.md)

## Project ontologies

Open `/projects` to author and verify project ontologies. Verified Protobuf revisions generate Rust, TypeScript, and PostgreSQL contracts. The editor opens a PR for review and type checking. [Ontology workflow and setup](docs/ontology-workflow.md)

## Amplify Gen 3

Build locally with Docker, then upload the bundle to Amplify. Use an AWS CLI that supports `aws amplifygen3` and sign in to the `thom_mango_sandbox` profile.

```sh
npm run amplify:build
npm run amplify:deploy -- preview
```

The build uses the checked-out Git commit and packages TanStack Start's Node server and the Storybook catalog for Linux ARM64. Local environment files and uncommitted edits stay outside the bundle. The deploy command defaults to preview. After verifying preview, run `npm run amplify:deploy -- production` from the same commit to publish the same artifact. Amplify provides the Supabase variables at runtime.

Set `OGENTIC_AWS_CLI` if the Gen 3 CLI is outside your PATH. Set `OGENTIC_AWS_PROFILE` to use another profile for AWS account `396608773802`.

## Local CloudFormation IDE

1. With Docker Engine 28 or newer and Docker Compose available, run `npm run ide:up` from the checkout. The image build downloads the editor dependencies, validation tools, and CloudFormation schemas.
2. Run `npm run dev`, open `http://app.ogentic.localhost:4173/ide`, and choose **Launch local IDE**.
3. Open a sample template or use the integrated terminal to follow the workspace README. CloudFormation completions use cached `us-east-1` schemas. To apply language features to a new file, name it with `.template` or `.cfn` followed by `.yaml`, `.yml`, or `.json`.
4. Download any files you want to keep from the Explorer, then run `npm run ide:down`. Stopping the workbench clears its temporary filesystem.

The editor and terminal run offline in a container with access to the sample workspace. The gateway listens on loopback port 4174 and is reachable only from the same machine. The public `/ide` page provides local setup instructions.
