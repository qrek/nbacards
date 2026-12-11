import { cookies } from "next/headers";

export async function POST(req: Request) {
  const { pin } = await req.json().catch(() => ({ pin: "" }));
  const expected = process.env.APP_PIN;
  if (expected && pin !== expected) {
    await new Promise((r) => setTimeout(r, 600)); // freine le bruteforce
    return Response.json({ ok: false }, { status: 401 });
  }
  (await cookies()).set("pin", String(pin ?? ""), { httpOnly: true, secure: true, sameSite: "lax", maxAge: 30 * 86400, path: "/" });
  return Response.json({ ok: true });
}
