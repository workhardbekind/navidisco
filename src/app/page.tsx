import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { CreateRoomForm } from "@/components/CreateRoomForm";
import { DeleteRoomButton } from "@/components/DeleteRoomButton";

export const dynamic = "force-dynamic";

export default async function Home() {
  const rooms = await prisma.room.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-10">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-4xl font-semibold tracking-tight">navidisco</h1>
          <p className="mt-2 text-zinc-400">
            Shared listening sessions. Add tracks, chat, listen together.
          </p>
        </div>
        <a
          href="https://ko-fi.com/workhardbekind"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center transition-opacity hover:opacity-80"
          aria-label="Support on Ko-fi"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="https://storage.ko-fi.com/cdn/brandasset/v2/kofi_symbol.png"
            alt="Support on Ko-fi"
            className="h-9 w-auto sm:hidden"
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="https://storage.ko-fi.com/cdn/brandasset/v2/support_me_on_kofi_beige.png"
            alt="Support me on Ko-fi"
            className="hidden h-9 w-auto sm:block"
          />
        </a>
      </header>

      <section className="mt-10">
        <h2 className="text-lg font-medium text-zinc-300">Start a room</h2>
        <CreateRoomForm />
      </section>

      <section className="mt-12">
        <h2 className="text-lg font-medium text-zinc-300">Rooms</h2>
        {rooms.length === 0 ? (
          <p className="mt-3 text-zinc-500">No rooms yet — start one above.</p>
        ) : (
          <ul className="mt-3 divide-y divide-zinc-800 rounded-lg border border-zinc-800">
            {rooms.map((r) => (
              <li key={r.id} className="flex items-center">
                <Link
                  href={`/r/${r.slug ?? r.id}`}
                  className="flex flex-1 items-center justify-between px-4 py-3 hover:bg-zinc-900"
                >
                  <span className="font-medium">{r.name}</span>
                  <span className="text-sm text-zinc-500">
                    hosted by {r.hostName}
                  </span>
                </Link>
                <DeleteRoomButton roomKey={r.slug ?? r.id} roomName={r.name} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
