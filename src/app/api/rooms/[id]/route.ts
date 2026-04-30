import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateAdmin } from "@/lib/auth";

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const headerName = req.headers.get("x-navidisco-name") ?? "";
  const headerPassword = req.headers.get("x-navidisco-password") ?? "";
  if (!validateAdmin(headerName, headerPassword)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const { id } = await params;
  const room =
    (await prisma.room.findUnique({ where: { slug: id } })) ??
    (await prisma.room.findUnique({ where: { id } }));
  if (!room) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  await prisma.room.delete({ where: { id: room.id } });
  return NextResponse.json({ ok: true });
}
