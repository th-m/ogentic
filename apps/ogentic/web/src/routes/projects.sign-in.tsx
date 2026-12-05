import { createFileRoute } from "@tanstack/react-router";
import { Container } from "@/components/container";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { renderPublishedRoute } from "../platform/render-published-route";
import { projectReturnPath, projectSignInStatus, redirectToProject, signInMessages } from "../project-navigation";
import { readProjectSignIn, sendSignInLink } from "../server/project-auth";

type ProjectSignInSearch = { next?: string; status?: keyof typeof signInMessages };

export const Route = createFileRoute("/projects/sign-in")({
  validateSearch: (search): ProjectSignInSearch => ({
    next: search.next == null ? undefined : projectReturnPath(search.next),
    status: projectSignInStatus(search.status),
  }),
  loaderDeps: ({ search }) => ({ next: search.next }),
  loader: async ({ deps }) => {
    const { configured, authenticated } = await readProjectSignIn();
    if (authenticated) throw redirectToProject(deps.next);
    return { configured };
  },
  component: ProjectSignIn,
});

function ProjectSignIn() {
  const { configured } = Route.useLoaderData();
  const { next, status } = Route.useSearch();

  return renderPublishedRoute("/projects/sign-in", {
    "sign-in-page": ({ props, slot }) => (
      <Container className="py-12">
        <section className="mx-auto max-w-md rounded-xl border bg-card p-6 sm:p-8">
          <h1 className="font-display text-2xl font-semibold">{props?.title ?? "Sign in to Projects"}</h1>
          {slot("content")}
        </section>
      </Container>
    ),
    "sign-in-form": ({ allowsAction }) => configured && allowsAction("request-sign-in", "project-auth") ? (
      <form method="post" action={sendSignInLink.url} className="mt-5 space-y-4">
        <input name="next" type="hidden" value={next ?? "/projects"} />
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="project-email">Email</label>
          <Input id="project-email" name="email" autoComplete="email" type="email" required maxLength={254} />
        </div>
        {status && <p role="status" className="text-sm text-muted-foreground">{signInMessages[status]}</p>}
        <Button type="submit">Send sign-in link</Button>
      </form>
    ) : <p className="mt-4 text-muted-foreground">Project sign-in is not configured.</p>,
  });
}
