"use client";

import { useState } from "react";
import { IconArrowUpRight, IconCircleCheck, IconCode, IconFileCode, IconLoader2, IconTerminal2 } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";

const workspaceOrigin = "http://ide.ogentic.localhost:4174";
export const localIdeAppOrigin = "http://app.ogentic.localhost:4173";
type Connection = "idle" | "connecting" | "unavailable" | "connected";

const statusLabels: Record<Connection, string> = {
  idle: "Ready to connect",
  connecting: "Checking the local service…",
  unavailable: "Local service unavailable",
  connected: "Local workspace connected",
};

export function LocalIde({ enabled }: { enabled: boolean }) {
  const [status, setStatus] = useState<Connection>("idle");

  async function launch() {
    if (!enabled || window.location.origin !== localIdeAppOrigin) {
      setStatus("unavailable");
      return;
    }

    setStatus("connecting");
    try {
      const response = await fetch(`${workspaceOrigin}/healthz`, {
        cache: "no-store",
        signal: AbortSignal.timeout(3500),
      });
      setStatus(response.ok ? "connected" : "unavailable");
    } catch {
      setStatus("unavailable");
    }
  }

  return (
    <section aria-label="Local IDE" className="overflow-hidden rounded-xl border bg-card shadow-xl shadow-black/15">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b bg-secondary/50 px-4 py-2 sm:px-5">
        <span className="inline-flex items-center gap-2 font-medium"><IconCode size={18} className="text-primary" aria-hidden="true" /> Workspace</span>
        <div className="flex flex-wrap items-center gap-3">
          <span role="status" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
            {status === "connected" && <IconCircleCheck size={16} className="text-emerald-300" aria-hidden="true" />}
            {enabled ? statusLabels[status] : "Local development only"}
          </span>
          {status === "connected" && (
            <Button asChild variant="outline" size="sm">
              <a href={workspaceOrigin} target="_blank" rel="noopener noreferrer">Open in new tab <IconArrowUpRight aria-hidden="true" /></a>
            </Button>
          )}
        </div>
      </div>
      {status === "connected" ? (
        <iframe
          title="CloudFormation code editor"
          src={workspaceOrigin}
          className="block h-[max(36rem,72vh)] w-full border-0 bg-background"
          sandbox="allow-scripts allow-same-origin allow-forms allow-downloads"
          allow="clipboard-read; clipboard-write"
          referrerPolicy="no-referrer"
        />
      ) : (
        <div className="grid gap-8 p-5 sm:p-8 lg:grid-cols-[1.05fr_0.95fr]">
          <div>
            <h2 className="font-display text-2xl font-bold">Start a local workspace</h2>
            <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
              With Node.js installed and Docker running, use these commands from the Ogentic checkout. Then open <code className="text-foreground">app.ogentic.localhost:4173/ide</code>.
            </p>
            <pre className="mt-4 overflow-x-auto rounded-lg border bg-background p-4 text-sm leading-6 text-foreground"><code>{"npm ci\nnpm run ide:up\nnpm run dev"}</code></pre>
            {enabled && (
              <Button type="button" onClick={launch} disabled={status === "connecting"} className="mt-4">
                {status === "connecting" && <IconLoader2 className="animate-spin" aria-hidden="true" />}
                {status === "unavailable" ? "Try again" : "Launch local IDE"}
              </Button>
            )}
            {status === "unavailable" && (
              <p className="mt-3 text-sm text-muted-foreground">Check that Docker Compose is running, then retry from <code>{localIdeAppOrigin}/ide</code>.</p>
            )}
          </div>
          <div className="rounded-lg border bg-background/55 p-5">
            <h2 className="font-display text-lg font-bold">In the workspace</h2>
            <ul className="mt-4 space-y-4 text-sm">
              <li className="flex items-start gap-3">
                <IconFileCode size={19} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                <span><strong className="font-medium">YAML and JSON templates</strong><span className="mt-0.5 block text-muted-foreground">Explore sample templates with CloudFormation completion, hover, and diagnostics.</span></span>
              </li>
              <li className="flex items-start gap-3">
                <IconTerminal2 size={19} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                <span><strong className="font-medium">Offline validation</strong><span className="mt-0.5 block text-muted-foreground">Run <code>cfn-lint</code> and <code>cfn-guard</code> in the terminal. Download your files before stopping the workspace.</span></span>
              </li>
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
