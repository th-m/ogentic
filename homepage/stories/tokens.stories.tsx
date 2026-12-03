import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const colors = ["background", "foreground", "card", "primary", "secondary", "muted", "accent", "destructive", "border", "ring"];

function Tokens() {
  return (
    <section className="mx-auto max-w-4xl space-y-8 p-4">
      <div>
        <h2 className="mb-4 font-display text-xl font-bold">Color</h2>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3">
          {colors.map((color) => (
            <div key={color} className="overflow-hidden rounded-lg border bg-card">
              <dd className="h-14 border-b" style={{ backgroundColor: `var(--${color})` }} />
              <dt className="px-2.5 py-2 font-mono text-xs">--{color}</dt>
            </div>
          ))}
        </dl>
      </div>
      <div>
        <h2 className="mb-4 font-display text-xl font-bold">Typography</h2>
        <p className="font-display text-3xl font-bold">Display · Manrope</p>
        <p className="mt-2 font-inter text-muted-foreground">Body · Inter</p>
        <p className="mt-2 font-mono text-sm text-muted-foreground">Monospace · System monospace</p>
      </div>
    </section>
  );
}

const meta = {
  title: "Foundations/Design tokens",
  component: Tokens,
  tags: ["!autodocs"],
} satisfies Meta<typeof Tokens>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Reference: Story = {};
