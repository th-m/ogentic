import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <article className={cn("overflow-hidden rounded-xl border bg-card", className)}>{children}</article>;
}

export function CardContent({ children }: { children: ReactNode }) {
  return <div className="px-5 pt-5 pb-7 md:px-7">{children}</div>;
}

export function CardTitle({ children }: { children: ReactNode }) {
  return <h3 className="font-display text-xl font-bold">{children}</h3>;
}

export function CardSkeleton({ children }: { children: ReactNode }) {
  return <div className="feature-canvas grid h-28 place-items-center border-b">{children}</div>;
}
