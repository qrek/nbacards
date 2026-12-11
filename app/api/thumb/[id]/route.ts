import { pinOk, unauthorized } from "@/lib/auth";
import { getThumb } from "@/lib/session";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await pinOk(req))) return unauthorized();
  const d = await getThumb((await ctx.params).id);
  const m = d?.match(/^data:(image\/\w+);base64,(.+)$/);
  if (!m) return new Response(null, { status: 404 });
  return new Response(Buffer.from(m[2], "base64"), { headers: { "Content-Type": m[1], "Cache-Control": "private, max-age=86400" } });
}
