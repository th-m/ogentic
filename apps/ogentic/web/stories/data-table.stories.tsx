import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { DataTable, type DataTableColumn } from "@/components/data-table";

type Project = {
  name: string;
  environment: string;
  status: string;
};

const columns: DataTableColumn<Project>[] = [
  { accessorKey: "name", header: "Project" },
  { accessorKey: "environment", header: "Environment" },
  { accessorKey: "status", header: "Status" },
];

const projects: Project[] = [
  { name: "Workspace", environment: "Development", status: "Ready" },
  { name: "Application graph", environment: "Production", status: "Ready" },
  { name: "Design system", environment: "Preview", status: "Building" },
  { name: "Release dashboard", environment: "Production", status: "Ready" },
  { name: "Infrastructure editor", environment: "Development", status: "Pending" },
];

function ProjectTable({ data }: { data: Project[] }) {
  return <DataTable caption="Projects" columns={columns} data={data} initialPageSize={3} />;
}

const meta = {
  title: "Features/Data Table",
  component: ProjectTable,
  args: { data: projects },
} satisfies Meta<typeof ProjectTable>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Projects: Story = {};
export const Empty: Story = { args: { data: [] } };
