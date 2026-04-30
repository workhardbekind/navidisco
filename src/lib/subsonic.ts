import crypto from "node:crypto";

const CLIENT = "navidisco";
const VERSION = "1.16.1";

function env(): { url: string; user: string; password: string } {
  const url = process.env.NAVIDROME_URL;
  const user = process.env.NAVIDROME_USER;
  const password = process.env.NAVIDROME_PASSWORD;
  if (!url || !user || !password) {
    throw new Error(
      "Missing Navidrome env vars: NAVIDROME_URL, NAVIDROME_USER, NAVIDROME_PASSWORD",
    );
  }
  return { url, user, password };
}

function authParams(): URLSearchParams {
  const { user, password } = env();
  const salt = crypto.randomBytes(8).toString("hex");
  const token = crypto.createHash("md5").update(password + salt).digest("hex");
  return new URLSearchParams({
    u: user,
    t: token,
    s: salt,
    v: VERSION,
    c: CLIENT,
    f: "json",
  });
}

function endpoint(method: string, extra: Record<string, string> = {}): string {
  const { url } = env();
  const params = authParams();
  for (const [k, v] of Object.entries(extra)) params.set(k, v);
  return `${url}/rest/${method}?${params.toString()}`;
}

async function callJson<T>(method: string, extra: Record<string, string> = {}): Promise<T> {
  const res = await fetch(endpoint(method, extra));
  if (!res.ok) throw new Error(`Subsonic ${method} HTTP ${res.status}`);
  const json = await res.json();
  const sub = json["subsonic-response"];
  if (sub?.status !== "ok") {
    throw new Error(`Subsonic ${method} error: ${sub?.error?.message ?? "unknown"}`);
  }
  return sub as T;
}

export type SubsonicSong = {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverArt?: string;
  suffix?: string;
};

type Search3Response = {
  searchResult3?: {
    artist?: { id: string; name: string }[];
    album?: { id: string; name: string; artist: string; coverArt?: string }[];
    song?: SubsonicSong[];
  };
};

export async function search3(query: string, songCount = 25): Promise<SubsonicSong[]> {
  const r = await callJson<Search3Response>("search3.view", {
    query,
    songCount: String(songCount),
    artistCount: "0",
    albumCount: "0",
  });
  return r.searchResult3?.song ?? [];
}

export async function getSong(id: string): Promise<SubsonicSong> {
  const r = await callJson<{ song: SubsonicSong }>("getSong.view", { id });
  return r.song;
}

export type SubsonicPlaylistSummary = {
  id: string;
  name: string;
  public: boolean;
  songCount: number;
  duration: number;
  owner?: string;
  coverArt?: string;
};

export async function getPublicPlaylists(): Promise<SubsonicPlaylistSummary[]> {
  const r = await callJson<{ playlists?: { playlist?: SubsonicPlaylistSummary[] } }>(
    "getPlaylists.view",
  );
  const all = r.playlists?.playlist ?? [];
  return all.filter((p) => p.public);
}

export async function getPlaylist(
  id: string,
): Promise<SubsonicPlaylistSummary & { entry: SubsonicSong[] }> {
  const r = await callJson<{ playlist: SubsonicPlaylistSummary & { entry?: SubsonicSong[] } }>(
    "getPlaylist.view",
    { id },
  );
  return { ...r.playlist, entry: r.playlist.entry ?? [] };
}

// URL the audio proxy will fetch from. format=raw tells Navidrome to serve
// the original file unconverted — highest possible quality.
export function streamUrl(id: string): string {
  return endpoint("stream.view", { id, format: "raw" });
}

// URL for cover art. Public-ish (still includes auth token) — fine to expose
// since the token is short-lived per-request and only grants this method.
export function coverArtUrl(id: string, size = 300): string {
  return endpoint("getCoverArt.view", { id, size: String(size) });
}
