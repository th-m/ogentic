import { createServerClient } from "@supabase/ssr";
import type { CookieOptions } from "@supabase/ssr";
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
}) {
  const config = ontologyAuthConfig();
  return config && createServerClient<OntologyDatabase>(config.url, config.key, {
    cookies,
    cookieOptions: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" },
  });
}

export function projectReturnPath(path: unknown): string {
  if (typeof path === "string" && /^\/projects(?:\/[a-z0-9]+(?:-[a-z0-9]+)*\/ontology)?$/.test(path)) {
    return path;
  }
  return "/projects";
}
