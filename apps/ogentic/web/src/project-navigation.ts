import { redirect } from "@tanstack/react-router";
import { ontologyProjectSlug } from "@contracts/domains/projects/ontology";

export const privateProjectHeaders = { "cache-control": "private, no-store" };

export const signInMessages = {
  sent: "If this address has an account, a sign-in link will arrive by email.",
  expired: "The sign-in link expired or was opened in a different browser. Request a new link.",
  email: "Enter a valid email address.",
  unavailable: "Sign-in is temporarily unavailable.",
} as const;

type SignInStatus = keyof typeof signInMessages;

export function projectSignInStatus(value: unknown): SignInStatus | undefined {
  if (typeof value === "string" && Object.hasOwn(signInMessages, value)) return value as SignInStatus;
}

function returnProject(path: unknown) {
  const match = typeof path === "string" ? /^\/projects\/([^/]+)\/(ontology|components)$/.exec(path) : null;
  if (!match || !ontologyProjectSlug.test(match[1])) return undefined;
  return { slug: match[1], surface: match[2] === "components" ? "components" : "ontology" } as const;
}

export function projectReturnPath(path: unknown) {
  const project = returnProject(path);
  return project ? `/projects/${project.slug}/${project.surface}` : "/projects";
}

export function redirectToProject(path: unknown) {
  const project = returnProject(path);
  if (!project) return redirect({ to: "/projects", headers: privateProjectHeaders });
  const params = { projectSlug: project.slug };
  const to = project.surface === "components" ? "/projects/$projectSlug/components" : "/projects/$projectSlug/ontology";
  return redirect({ to, params, headers: privateProjectHeaders });
}

export function redirectToProjectSignIn(next?: string, status?: SignInStatus, statusCode = 307) {
  return redirect({
    to: "/projects/sign-in",
    search: { next, status },
    statusCode,
    headers: privateProjectHeaders,
  });
}
