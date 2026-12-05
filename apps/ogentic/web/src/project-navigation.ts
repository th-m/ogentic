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

function returnProjectSlug(path: unknown) {
  const slug = typeof path === "string" ? /^\/projects\/([^/]+)\/ontology$/.exec(path)?.[1] : undefined;
  return slug && ontologyProjectSlug.test(slug) ? slug : undefined;
}

export function projectReturnPath(path: unknown) {
  const slug = returnProjectSlug(path);
  return slug ? `/projects/${slug}/ontology` : "/projects";
}

export function redirectToProject(path: unknown) {
  const projectSlug = returnProjectSlug(path);
  return projectSlug
    ? redirect({ to: "/projects/$projectSlug/ontology", params: { projectSlug }, headers: privateProjectHeaders })
    : redirect({ to: "/projects", headers: privateProjectHeaders });
}

export function redirectToProjectSignIn(next?: string, status?: SignInStatus, statusCode = 307) {
  return redirect({
    to: "/projects/sign-in",
    search: { next, status },
    statusCode,
    headers: privateProjectHeaders,
  });
}
