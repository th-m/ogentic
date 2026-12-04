import { NextResponse, type NextRequest } from "next/server";
import { createOntologySession } from "@/lib/ontology-session";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createOntologySession({
    getAll: () => request.cookies.getAll(),
    setAll: (updates) => {
      for (const { name, value } of updates) request.cookies.set(name, value);
      response = NextResponse.next({ request });
      for (const { name, value, options } of updates) response.cookies.set(name, value, options);
    },
  });
  await supabase?.auth.getClaims();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = { matcher: ["/projects/:path*"] };
