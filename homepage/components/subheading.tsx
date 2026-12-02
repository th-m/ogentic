import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export function Subheading({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn("max-w-xl font-inter text-base text-muted-foreground md:text-lg", className)}>{children}</p>;
}
