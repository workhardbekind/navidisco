import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { uniqueSlug } from "@/lib/slug";

export async function GET() {
  const rooms = await prisma.room.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return NextResponse.json(
    rooms.map((r) => ({
      id: r.id,
      slug: r.slug,
      key: r.slug ?? r.id,
      name: r.name,
      hostName: r.hostName,
      createdAt: r.createdAt.toISOString(),
    })),
  );
}

export async function POST(req: Request) {
  const body = (await req.json()) as { name?: string; hostName?: string };
  const name = body.name?.trim().slice(0, 60);
  const hostName = body.hostName?.trim().slice(0, 32);
  if (!name || !hostName) {
    return NextResponse.json({ error: "name and hostName required" }, { status: 400 });
  }
  const slug = await uniqueSlug(name);
  const room = await prisma.room.create({ data: { name, hostName, slug } });
  return NextResponse.json({ id: room.slug ?? room.id });
}
