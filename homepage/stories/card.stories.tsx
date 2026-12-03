import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { IconTopologyStar3 } from "@tabler/icons-react";
import { Card, CardContent, CardSkeleton, CardTitle } from "@/components/features/card";

function CardExample({ title, description, illustration }: { title: string; description: string; illustration: boolean }) {
  return (
    <Card className="mx-auto max-w-sm">
      {illustration && <CardSkeleton><IconTopologyStar3 size={40} className="text-primary" aria-hidden="true" /></CardSkeleton>}
      <CardContent>
        <CardTitle>{title}</CardTitle>
        <p className="mt-2 text-muted-foreground">{description}</p>
      </CardContent>
    </Card>
  );
}

const meta = {
  title: "Components/Card",
  component: CardExample,
  args: { title: "Application graph", description: "Explore how applications, environments, and infrastructure connect.", illustration: true },
  parameters: { layout: "padded" },
} satisfies Meta<typeof CardExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};
export const TextOnly: Story = { args: { illustration: false } };
