"use server";

import { redirect } from "next/navigation";
import { ontologyServerClient } from "@/lib/ontology-server";
import { ontologyWebOrigin, projectReturnPath } from "@/lib/ontology-session";

export async function sendSignInLink(form: FormData) {
  const next = projectReturnPath(form.get("next"));
  const email = form.get("email");
  const signIn = `/projects/sign-in?next=${encodeURIComponent(next)}`;
  const origin = ontologyWebOrigin();
  const supabase = await ontologyServerClient(true);
  if (!supabase || !origin) redirect(`${signIn}&status=unavailable`);
  if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) {
    redirect(`${signIn}&status=email`);
  }

  const callback = new URL("/auth/confirm", origin);
  callback.searchParams.set("next", next);
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: callback.href, shouldCreateUser: false },
  });
  if ((error?.status ?? 0) >= 500) redirect(`${signIn}&status=unavailable`);
  redirect(`${signIn}&status=sent`);
}

export async function signOutProjects() {
  const supabase = await ontologyServerClient(true);
  await supabase?.auth.signOut({ scope: "local" });
  redirect("/projects/sign-in");
}
