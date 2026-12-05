import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, queryOptions } from "@tanstack/react-query";
import { Effect } from "effect";
import { AipError, runAipEffect } from "../../../contracts/domains/projects/aip.ts";

test("a Query operation preserves its tagged Effect failure", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const error = new AipError({ code: "NOT_FOUND", reason: "PROJECT_NOT_FOUND", message: "Project not found." });
  const options = queryOptions({
    queryKey: ["project", "missing"], retry: false,
    queryFn: ({ signal }) => runAipEffect(Effect.fail(error), signal),
  });
  await assert.rejects(client.fetchQuery(options), (observed) => observed === error);
  client.clear();
});

test("cancelling a Query operation interrupts its transport", { timeout: 2000 }, async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const ready = Promise.withResolvers();
  const work = Effect.tryPromise({
    try: (signal) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      ready.resolve(signal);
    }),
    catch: () => new AipError({ code: "UNAVAILABLE", reason: "TRANSPORT_FAILURE", message: "Transport failed." }),
  });
  const options = queryOptions({
    queryKey: ["project", "slow"], retry: false,
    queryFn: ({ signal }) => runAipEffect(work, signal),
  });

  const pending = client.fetchQuery(options);
  const cancelled = assert.rejects(pending);
  const signal = await ready.promise;
  await client.cancelQueries({ queryKey: options.queryKey });
  await cancelled;
  assert.equal(signal.aborted, true);
  assert.equal(client.getQueryState(options.queryKey)?.error, null);
  client.clear();
});
