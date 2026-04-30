import { NextResponse } from "next/server";
import { getPublicPlaylists } from "@/lib/subsonic";

export async function GET() {
  try {
    const playlists = await getPublicPlaylists();
    return NextResponse.json(
      playlists.map((p) => ({
        id: p.id,
        name: p.name,
        songCount: p.songCount,
        duration: p.duration,
        owner: p.owner ?? null,
        coverArt: p.coverArt ? `/api/cover/${p.coverArt}` : null,
      })),
    );
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "failed to load playlists" }, { status: 500 });
  }
}
