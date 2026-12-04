import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { resolveAppApis } from "@contracts/domains/projects/api-components";
import { ApiConnections } from "@features/projects/inspect-graph/api-connections";
import { appSpec } from "@/app-spec";
import { exampleAwsAppSpec } from "./fixtures/aws-api-app-spec";

const meta = {
  title: "Features/API Connections",
  component: ApiConnections,
  decorators: [(Story) => <div className="mx-auto max-w-sm"><Story /></div>],
} satisfies Meta<typeof ApiConnections>;

export default meta;
type Story = StoryObj<typeof meta>;

export const HomepagePostgrest: Story = { args: { apis: resolveAppApis(appSpec) } };
export const ExampleAwsHttpApi: Story = { args: { apis: resolveAppApis(exampleAwsAppSpec) } };
