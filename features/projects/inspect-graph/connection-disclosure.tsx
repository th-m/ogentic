"use client";

import { IconChevronDown } from "@tabler/icons-react";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";

export function ConnectionDisclosure({ name, label, children }: {
  name: string;
  label: string;
  children: ReactNode;
}) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);

  return (
    <li className="rounded-lg border bg-card text-card-foreground">
      <Button
        type="button"
        variant="ghost"
        className="group h-auto min-h-11 w-full justify-between rounded-lg px-3 py-2 text-left whitespace-normal"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((current) => !current)}
      >
        <span className="min-w-0 wrap-anywhere">
          {name}
          <span className="block text-xs font-normal text-muted-foreground">{label}</span>
        </span>
        <IconChevronDown aria-hidden="true" className="group-aria-expanded:rotate-180" />
      </Button>
      <div id={panelId} className="border-t px-3 py-2 text-xs leading-relaxed" hidden={!expanded}>
        {children}
      </div>
    </li>
  );
}
