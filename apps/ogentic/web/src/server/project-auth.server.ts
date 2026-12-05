import { getCookies, getRequest, setCookie, setResponseHeader } from "@tanstack/react-start/server";
import { createOntologySession } from "@/lib/ontology-session";
import { privateProjectHeaders } from "../project-navigation";

const requestCookies = new WeakMap<Request, Map<string, string>>();

export function ontologyServerClient(signal?: AbortSignal) {
  setResponseHeader("cache-control", privateProjectHeaders["cache-control"]);
  const request = getRequest();
  const cookies = requestCookies.get(request) ?? new Map(Object.entries(getCookies()));
  requestCookies.set(request, cookies);

  return createOntologySession({
    getAll: () => Array.from(cookies, ([name, value]) => ({ name, value })),
    setAll: (updates) => {
      for (const { name, value, options } of updates) {
        if (options.maxAge === 0) cookies.delete(name);
        else cookies.set(name, value);
        setCookie(name, value, options);
      }
    },
  }, signal);
}
