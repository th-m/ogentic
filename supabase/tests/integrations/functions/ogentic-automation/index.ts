Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const { source } = await request.json();
  if (source !== "direct" && source !== "cron") {
    return Response.json({ error: "Unknown fixture source" }, { status: 400 });
  }
  return Response.json({ source, processed: true });
});
