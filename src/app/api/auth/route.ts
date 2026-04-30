import { NextResponse } from "next/server";
import { isAdminName, validateAdmin } from "@/lib/auth";

export async function POST(req: Request) {
  const body = (await req.json()) as { name?: string; password?: string };
  const name = (body.name ?? "").trim();
  if (!name) {
    return NextResponse.json({ error: "name required" }, { status: 400 });
  }
  if (!isAdminName(name)) {
    return NextResponse.json({ ok: true, admin: false });
  }
  if (!body.password) {
    return NextResponse.json({ needsPassword: true }, { status: 401 });
  }
  if (!validateAdmin(name, body.password)) {
    return NextResponse.json({ wrongPassword: true }, { status: 401 });
  }
  return NextResponse.json({ ok: true, admin: true });
}
