import { readHomepage } from "@/lib/homepage";

export async function GET(request: Request) {
  try {
    const preview = new URL(request.url).searchParams.get("demo") === "1";
    return Response.json(await readHomepage(preview), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error(error);
    return Response.json({ error: "Homepage data is temporarily unavailable." }, { status: 502 });
  }
}
