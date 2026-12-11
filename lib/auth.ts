import { cookies } from "next/headers";

export async function pinOk(req: Request): Promise<boolean> {
  const pin = process.env.APP_PIN;
  if (!pin) return true; // pas de PIN configuré (dev local)
  const given = req.headers.get("x-pin") || (await cookies()).get("pin")?.value;
  return given === pin;
}
export const unauthorized = () => Response.json({ error: "PIN requis" }, { status: 401 });
