import { redirect } from "next/navigation";
import { Container } from "@/components/container";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ontologyServerClient } from "@/lib/ontology-server";
import { ontologyWebOrigin, projectReturnPath } from "@/lib/ontology-session";
import { sendSignInLink } from "../actions";

const messages = {
  sent: "If this address has an account, a sign-in link will arrive by email.",
  expired: "The sign-in link expired or was opened in a different browser. Request a new link.",
  email: "Enter a valid email address.",
  unavailable: "Sign-in is temporarily unavailable.",
} as const;

export default async function ProjectSignIn({ searchParams }: {
  searchParams: Promise<{ next?: string | string[]; status?: string | string[] }>;
}) {
  const { next, status } = await searchParams;
  const returnPath = projectReturnPath(next);
  const client = await ontologyServerClient();
  if (client) {
    const { data } = await client.auth.getClaims();
    if (data?.claims.sub) redirect(returnPath);
  }
  const configured = client && ontologyWebOrigin();
  const message = typeof status === "string" && Object.hasOwn(messages, status)
    ? messages[status as keyof typeof messages]
    : null;

  return (
    <Container className="py-12">
      <section className="mx-auto max-w-md rounded-xl border bg-card p-6 sm:p-8">
        <h1 className="font-display text-2xl font-semibold">Sign in to Projects</h1>
        {configured ? (
          <form action={sendSignInLink} className="mt-5 space-y-4">
            <input name="next" type="hidden" value={returnPath} />
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="project-email">Email</label>
              <Input id="project-email" name="email" autoComplete="email" type="email" required maxLength={254} />
            </div>
            {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
            <Button type="submit">Send sign-in link</Button>
          </form>
        ) : <p className="mt-4 text-muted-foreground">Project sign-in is not configured.</p>}
      </section>
    </Container>
  );
}
