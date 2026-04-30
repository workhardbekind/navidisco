import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { RoomView } from "@/components/RoomView";

export const dynamic = "force-dynamic";

export default async function RoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const room =
    (await prisma.room.findUnique({ where: { slug: id } })) ??
    (await prisma.room.findUnique({ where: { id } }));
  if (!room) notFound();
  return <RoomView roomId={id} initialName={room.name} />;
}
