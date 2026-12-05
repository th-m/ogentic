import { createServerClient } from "@supabase/ssr";
import type { CookieOptions } from "@supabase/ssr";
import type { JsonValue } from "@bufbuild/protobuf";
import type { ComponentGraphDraft, ComponentGraphJob, ComponentGraphOverview } from "@contracts/domains/projects/component-graph";
import type {
  OntologyDraft,
  OntologyFiles,
  OntologyJob,
  OntologyJobKind,
  OntologyOverview,
  OntologyProjectMembership,
} from "@contracts/domains/projects/ontology";

type OntologyDatabase = {
  public: {
    Tables: Record<never, never>;
    Views: Record<never, never>;
    Functions: {
      ontology_projects: { Args: never; Returns: OntologyProjectMembership[] };
      ontology_project: { Args: { p_slug: string }; Returns: OntologyOverview };
      ontology_save_draft: {
        Args: { p_slug: string; p_expected_version: number; p_files: OntologyFiles };
        Returns: OntologyDraft;
      };
      ontology_enqueue: {
        Args: { p_slug: string; p_expected_version: number; p_kind: OntologyJobKind; p_revision_id: string | null };
        Returns: OntologyJob;
      };
      ontology_get_job: { Args: { p_slug: string; p_id: string }; Returns: OntologyJob };
      component_graph_project: { Args: { p_slug: string }; Returns: ComponentGraphOverview };
      component_graph_save_draft: {
        Args: { p_slug: string; p_expected_version: number; p_graph: JsonValue };
        Returns: ComponentGraphDraft;
      };
      component_graph_enqueue: {
        Args: { p_slug: string; p_expected_version: number; p_kind: OntologyJobKind; p_revision_id: string | null };
        Returns: ComponentGraphJob;
      };
      component_graph_get_job: { Args: { p_slug: string; p_id: string }; Returns: ComponentGraphJob };
    };
  };
};

type CookieUpdate = { name: string; value: string; options: CookieOptions };

export function ontologyAuthConfig() {
  const url = process.env.OGENTIC_SUPABASE_URL;
  const key = process.env.OGENTIC_SUPABASE_PUBLISHABLE_KEY;
  return url && key?.startsWith("sb_publishable_") ? { url, key } : null;
}

export function ontologyWebOrigin(): string | null {
  try {
    const url = new URL(process.env.OGENTIC_WEB_ORIGIN ?? "");
    if (url.protocol !== "https:" && !(url.protocol === "http:" && process.env.NODE_ENV === "development")) return null;
    if (url.username || url.password || url.href !== `${url.origin}/`) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function createOntologySession(cookies: {
  getAll: () => { name: string; value: string }[];
  setAll: (updates: CookieUpdate[]) => void;
}, signal?: AbortSignal) {
  const config = ontologyAuthConfig();
  return config && createServerClient<OntologyDatabase>(config.url, config.key, {
    cookies,
    cookieOptions: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" },
    ...(signal && { global: { fetch: (input, init) => fetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    }) } }),
  });
}
