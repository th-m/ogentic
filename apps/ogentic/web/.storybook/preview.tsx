import { useLayoutEffect, type ReactNode } from "react";
import type { Preview } from "@storybook/nextjs-vite";
import "@fontsource-variable/inter";
import "@fontsource-variable/manrope";
import "../app/globals.css";

function PreviewTheme({ dark, children }: { dark: boolean; children: ReactNode }) {
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    return () => document.documentElement.classList.remove("dark");
  }, [dark]);

  return <div className="min-h-full bg-background font-sans text-foreground antialiased">{children}</div>;
}

const preview: Preview = {
  tags: ["autodocs"],
  globalTypes: {
    theme: {
      description: "Ogentic preview theme",
      toolbar: {
        icon: "mirror",
        dynamicTitle: true,
        items: [{ value: "dark", title: "Dark" }, { value: "light", title: "Light" }],
      },
    },
  },
  initialGlobals: { theme: "dark" },
  parameters: {
    backgrounds: { disable: true },
    options: { storySort: { order: ["Foundations", "Components"] } },
    viewport: {
      options: {
        phone: { name: "Phone", styles: { width: "390px", height: "844px" }, type: "mobile" },
        tablet: { name: "Tablet", styles: { width: "768px", height: "1024px" }, type: "tablet" },
        desktop: { name: "Desktop", styles: { width: "1280px", height: "800px" }, type: "desktop" },
      },
    },
  },
  decorators: [(Story, { globals }) => (
    <PreviewTheme dark={globals.theme === "dark"}><Story /></PreviewTheme>
  )],
};

export default preview;
