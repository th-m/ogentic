import { createFileRoute } from "@tanstack/react-router";
import { projectReturnPath, redirectToProject, redirectToProjectSignIn } from "../project-navigation";
import { ontologyServerClient } from "../server/project-auth.server";

export const Route = createFileRoute("/auth/confirm")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { searchParams } = new URL(request.url);
        const next = projectReturnPath(searchParams.get("next"));
        const supabase = ontologyServerClient();
        const code = searchParams.get("code");
        const tokenHash = searchParams.get("token_hash");

        if (supabase && code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (!error) return redirectToProject(next);
        } else if (supabase && tokenHash && searchParams.get("type") === "email") {
          const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "email" });
          if (!error) return redirectToProject(next);
        }
        return redirectToProjectSignIn(next, "expired");
      },
    },
  },
});
