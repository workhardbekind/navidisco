import { NextResponse } from "next/server";
import { search3 } from "@/lib/subsonic";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q")?.trim();
  if (!q) return NextResponse.json([]);
  try {
    const songs = await search3(q, 30);
    return NextResponse.json(
      songs.map((s) => ({
        id: s.id,
        title: s.title,
        artist: s.artist,
        album: s.album,
        duration: s.duration,
        coverArt: s.coverArt ? `/api/cover/${s.coverArt}` : null,
      })),
    );
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "search failed" }, { status: 500 });
  }
}
