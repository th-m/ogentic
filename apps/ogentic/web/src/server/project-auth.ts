import { createServerFn } from "@tanstack/react-start";
import { ontologyWebOrigin } from "@/lib/ontology-session";
import { projectReturnPath, redirectToProjectSignIn } from "../project-navigation";
import { ontologyServerClient } from "./project-auth.server";

export const readProjectSignIn = createServerFn({ method: "GET" }).handler(async () => {
  const supabase = ontologyServerClient();
  if (!supabase) return { configured: false, authenticated: false };

  const { data } = await supabase.auth.getClaims();
  return { configured: !!ontologyWebOrigin(), authenticated: !!data?.claims.sub };
});

export const sendSignInLink = createServerFn({ method: "POST" })
  .validator((form: FormData) => {
    const fields = form instanceof FormData ? form : null;
    const email = fields?.get("email");
    return {
      email: typeof email === "string" ? email : null,
      next: projectReturnPath(fields?.get("next")),
    };
  })
  .handler(async ({ data: { email, next } }) => {
    const supabase = ontologyServerClient();
    const origin = ontologyWebOrigin();
    if (!supabase || !origin) return redirectToProjectSignIn(next, "unavailable", 303);
    if (email === null || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return redirectToProjectSignIn(next, "email", 303);
    }

    const callback = new URL("/auth/confirm", origin);
    callback.searchParams.set("next", next);
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: callback.href, shouldCreateUser: false },
    });
    return redirectToProjectSignIn(next, (error?.status ?? 0) >= 500 ? "unavailable" : "sent", 303);
  });

export const signOutProjects = createServerFn({ method: "POST" }).handler(async () => {
  const supabase = ontologyServerClient();
  await supabase?.auth.signOut({ scope: "local" });
  return redirectToProjectSignIn(undefined, undefined, 303);
});
