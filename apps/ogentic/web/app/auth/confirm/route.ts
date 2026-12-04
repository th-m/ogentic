import { redirect } from "next/navigation";
import { ontologyServerClient } from "@/lib/ontology-server";
import { projectReturnPath } from "@/lib/ontology-session";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const next = projectReturnPath(searchParams.get("next"));
  const supabase = await ontologyServerClient(true);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  if (supabase && code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) redirect(next);
  } else if (supabase && tokenHash && searchParams.get("type") === "email") {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: "email" });
    if (!error) redirect(next);
  }
  redirect(`/projects/sign-in?next=${encodeURIComponent(next)}&status=expired`);
}
