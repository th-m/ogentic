import type { Meta, StoryObj } from "@storybook/nextjs-vite";

const colors = [
  "background", "foreground", "card", "primary", "secondary", "muted", "accent",
  "destructive", "destructive-foreground", "border", "input", "ring",
  "sidebar", "sidebar-foreground", "sidebar-primary", "sidebar-primary-foreground",
  "sidebar-accent", "sidebar-accent-foreground", "sidebar-border", "sidebar-ring",
];

const radii = [
  ["sm", "rounded-sm"], ["md", "rounded-md"], ["lg", "rounded-lg"],
  ["xl", "rounded-xl"], ["2xl", "rounded-2xl"], ["3xl", "rounded-3xl"],
  ["4xl", "rounded-4xl"],
];

function Tokens() {
  return (
    <section className="mx-auto max-w-4xl space-y-8 p-4">
      <div>
        <h2 className="mb-4 font-display text-xl font-bold">Color</h2>
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-3">
          {colors.map((color) => (
            <li key={color} className="overflow-hidden rounded-lg border bg-card">
              <div aria-hidden="true" className="h-14 border-b" style={{ backgroundColor: `var(--${color})` }} />
              <div className="px-2.5 py-2 font-mono text-xs">--{color}</div>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h2 className="mb-4 font-display text-xl font-bold">Corner radii</h2>
        <ul className="flex flex-wrap gap-3">
          {radii.map(([size, className]) => (
            <li key={size} className={`grid h-14 w-28 place-items-center border bg-card font-mono text-xs ${className}`}>
              --radius-{size}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h2 className="mb-4 font-display text-xl font-bold">Typography</h2>
        <p className="font-display text-3xl font-bold">Display · Manrope</p>
        <p className="mt-2 font-sans text-muted-foreground">Body · Inter</p>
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
