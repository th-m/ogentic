import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Heading } from "@/components/heading";

const meta = {
  title: "Components/Heading",
  component: Heading,
  args: { children: "Application environments", as: "h2" },
  argTypes: {
    children: { name: "Text", control: "text" },
    as: { name: "Heading level", control: "select", options: ["h1", "h2"] },
  },
} satisfies Meta<typeof Heading>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};
