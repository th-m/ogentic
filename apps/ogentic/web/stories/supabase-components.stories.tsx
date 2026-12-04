import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { resolveAppSpec } from "@contracts/domains/projects/api-components";
import { ApiConnections } from "@features/projects/inspect-graph/api-connections";
import { SupabaseResources } from "@features/projects/inspect-graph/supabase-resources";
import { exampleSupabaseAppSpec } from "./fixtures/supabase-app-spec";

function ProjectConnections({ apis, supabaseResources }: ReturnType<typeof resolveAppSpec>) {
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4 md:grid-cols-2">
      <ApiConnections apis={apis} />
      <SupabaseResources resources={supabaseResources} />
    </div>
  );
}

const meta = {
  title: "Features/Supabase Components",
  component: ProjectConnections,
  parameters: { layout: "padded" },
} satisfies Meta<typeof ProjectConnections>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ComposedProject: Story = { args: resolveAppSpec(exampleSupabaseAppSpec) };
