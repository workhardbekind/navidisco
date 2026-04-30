import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
loadEnv();
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import next from "next";
import { Server as IOServer } from "socket.io";
import { prisma } from "./src/lib/prisma";
import { getSong, getPlaylist, streamUrl, coverArtUrl } from "./src/lib/subsonic";
import { consume as consumeQuota } from "./src/lib/rateLimit";
import { isAdminName, validateAdmin } from "./src/lib/auth";
import type {
  ChatMessageDTO,
  ClientToServer,
  PlaybackState,
  QueueItemDTO,
  RoomState,
  ServerToClient,
} from "./src/lib/types";

const port = parseInt(process.env.PORT ?? "6969", 10);
const dev = process.env.NODE_ENV !== "production";
const app = next({ dev });
const handle = app.getRequestHandler();

const advanceTimers = new Map<string, NodeJS.Timeout>();
const roomPresence = new Map<string, Map<string, string>>(); // roomId -> (socketId -> displayName)

function presenceList(roomId: string): string[] {
  const m = roomPresence.get(roomId);
  if (!m) return [];
  const seen = new Map<string, string>();
  for (const name of m.values()) {
    const key = name.toLowerCase();
    if (!seen.has(key)) seen.set(key, name);
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

function broadcastPresence(io: IOServer, roomId: string) {
  io.to(roomId).emit("presence:update", presenceList(roomId));
}

function clearAdvance(roomId: string) {
  const t = advanceTimers.get(roomId);
  if (t) {
    clearTimeout(t);
    advanceTimers.delete(roomId);
  }
}

function scheduleAdvance(roomId: string, ms: number, run: () => void) {
  clearAdvance(roomId);
  advanceTimers.set(roomId, setTimeout(run, Math.max(0, ms)));
}

async function buildPlayback(roomId: string): Promise<PlaybackState> {
  const room = await prisma.room.findUniqueOrThrow({ where: { id: roomId } });
  const startedAt = room.currentStartedAt != null ? Number(room.currentStartedAt) : null;
  const pausedAt = room.currentPausedAt != null ? Number(room.currentPausedAt) : null;
  let title: string | null = null,
    artist: string | null = null,
    album: string | null = null,
    duration = 0,
    coverArt: string | null = null;
  if (room.currentTrackId) {
    try {
      const s = await getSong(room.currentTrackId);
      title = s.title;
      artist = s.artist;
      album = s.album;
      duration = s.duration;
      coverArt = s.coverArt ? `/api/cover/${s.coverArt}` : null;
    } catch {}
  }
  return {
    trackId: room.currentTrackId,
    title,
    artist,
    album,
    duration,
    coverArt,
    startedAt,
    paused: room.currentPaused,
    pausedAt,
    serverNow: Date.now(),
  };
}

async function buildQueue(roomId: string): Promise<QueueItemDTO[]> {
  const items = await prisma.queueItem.findMany({
    where: { roomId },
    orderBy: { position: "asc" },
  });
  return items.map((q) => ({
    id: q.id,
    trackId: q.trackId,
    title: q.title,
    artist: q.artist,
    album: q.album,
    duration: q.duration,
    coverArt: q.coverArt ? `/api/cover/${q.coverArt}` : null,
    addedBy: q.addedBy,
    position: q.position,
  }));
}

async function buildState(roomId: string): Promise<RoomState> {
  const room = await prisma.room.findUniqueOrThrow({ where: { id: roomId } });
  const [playback, queue, messages] = await Promise.all([
    buildPlayback(roomId),
    buildQueue(roomId),
    prisma.chatMessage.findMany({
      where: { roomId },
      orderBy: { sentAt: "asc" },
      take: 200,
    }),
  ]);
  return {
    id: room.id,
    name: room.name,
    hostName: room.hostName,
    playback,
    queue,
    messages: messages.map((m) => ({
      id: m.id,
      name: m.name,
      text: m.text,
      sentAt: m.sentAt.getTime(),
    })),
  };
}

async function startNextTrack(io: IOServer, roomId: string) {
  // Guard: room may have been deleted while a timer was pending.
  const exists = await prisma.room.findUnique({ where: { id: roomId } });
  if (!exists) {
    clearAdvance(roomId);
    roomPresence.delete(roomId);
    return;
  }
  const nextItem = await prisma.queueItem.findFirst({
    where: { roomId },
    orderBy: { position: "asc" },
  });
  if (!nextItem) {
    await prisma.room.update({
      where: { id: roomId },
      data: {
        currentTrackId: null,
        currentStartedAt: null,
        currentPaused: false,
        currentPausedAt: null,
      },
    });
    clearAdvance(roomId);
    io.to(roomId).emit("playback:update", await buildPlayback(roomId));
    io.to(roomId).emit("queue:update", []);
    return;
  }
  const startedAt = Date.now();
  await prisma.$transaction([
    prisma.queueItem.delete({ where: { id: nextItem.id } }),
    prisma.room.update({
      where: { id: roomId },
      data: {
        currentTrackId: nextItem.trackId,
        currentStartedAt: BigInt(startedAt),
        currentPaused: false,
        currentPausedAt: null,
      },
    }),
  ]);
  scheduleAdvance(roomId, nextItem.duration * 1000, () => {
    void startNextTrack(io, roomId);
  });
  io.to(roomId).emit("playback:update", await buildPlayback(roomId));
  io.to(roomId).emit("queue:update", await buildQueue(roomId));
}

async function pauseRoom(io: IOServer, roomId: string) {
  const room = await prisma.room.findUniqueOrThrow({ where: { id: roomId } });
  if (!room.currentTrackId || room.currentPaused) return;
  clearAdvance(roomId);
  await prisma.room.update({
    where: { id: roomId },
    data: { currentPaused: true, currentPausedAt: BigInt(Date.now()) },
  });
  io.to(roomId).emit("playback:update", await buildPlayback(roomId));
}

async function resumeRoom(io: IOServer, roomId: string) {
  const room = await prisma.room.findUniqueOrThrow({ where: { id: roomId } });
  if (!room.currentTrackId || !room.currentPaused || room.currentStartedAt == null || room.currentPausedAt == null)
    return;
  const elapsed = Number(room.currentPausedAt) - Number(room.currentStartedAt);
  const newStarted = Date.now() - elapsed;
  await prisma.room.update({
    where: { id: roomId },
    data: {
      currentPaused: false,
      currentPausedAt: null,
      currentStartedAt: BigInt(newStarted),
    },
  });
  let durationMs = 0;
  try {
    const song = await getSong(room.currentTrackId);
    durationMs = song.duration * 1000;
  } catch {}
  if (durationMs > 0) {
    scheduleAdvance(roomId, durationMs - elapsed, () => {
      void startNextTrack(io, roomId);
    });
  }
  io.to(roomId).emit("playback:update", await buildPlayback(roomId));
}

// Audio + cover proxy handlers — keep Navidrome creds server-side.
async function proxyMedia(
  kind: "stream" | "cover",
  id: string,
  req: IncomingMessage,
  res: ServerResponse,
) {
  const upstreamUrl = kind === "stream" ? streamUrl(id) : coverArtUrl(id, 600);
  const headers: Record<string, string> = {};
  if (kind === "stream" && req.headers.range) headers.Range = req.headers.range;
  const upstream = await fetch(upstreamUrl, { headers });
  res.statusCode = upstream.status;
  for (const h of [
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
    "cache-control",
    "etag",
    "last-modified",
  ]) {
    const v = upstream.headers.get(h);
    if (v) res.setHeader(h, v);
  }
  if (kind === "stream" && !res.getHeader("accept-ranges")) {
    res.setHeader("accept-ranges", "bytes");
  }
  if (!upstream.body) {
    res.end();
    return;
  }
  Readable.fromWeb(upstream.body as never).pipe(res);
}

void app.prepare().then(() => {
  const httpServer = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const m = url.pathname.match(/^\/api\/(stream|cover)\/(.+)$/);
      if (m) {
        await proxyMedia(m[1] as "stream" | "cover", decodeURIComponent(m[2]), req, res);
        return;
      }
      await handle(req, res);
    } catch (err) {
      console.error("request failed", err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end("server error");
      }
    }
  });

  const io: IOServer<ClientToServer, ServerToClient> = new IOServer(httpServer, {
    cors: { origin: false },
  });

  io.on("connection", (socket) => {
    // joinedRoom is the URL key the client uses (slug or cuid).
    // internalRoomId is the canonical Room.id (cuid). Old rooms have no slug,
    // so the two are equal there. New rooms differ.
    let joinedRoom: string | null = null;
    let internalRoomId: string | null = null;
    let displayName = "guest";
    let isAdmin = false;

    socket.on("room:join", async (roomKey, name, password) => {
      try {
        const cleaned = (name ?? "guest").trim().slice(0, 32) || "guest";
        if (isAdminName(cleaned)) {
          if (!validateAdmin(cleaned, password)) {
            socket.emit("auth:fail", password ? "wrongPassword" : "needsPassword");
            return;
          }
          isAdmin = true;
        } else {
          isAdmin = false;
        }
        const room =
          (await prisma.room.findUnique({ where: { slug: roomKey } })) ??
          (await prisma.room.findUnique({ where: { id: roomKey } }));
        if (!room) {
          socket.emit("error:msg", "Room not found");
          return;
        }
        joinedRoom = roomKey;
        internalRoomId = room.id;
        displayName = cleaned;
        await socket.join(internalRoomId);
        socket.emit("room:state", await buildState(internalRoomId));
        let pmap = roomPresence.get(internalRoomId);
        if (!pmap) {
          pmap = new Map();
          roomPresence.set(internalRoomId, pmap);
        }
        pmap.set(socket.id, displayName);
        broadcastPresence(io, internalRoomId);
      } catch (e) {
        console.error(e);
        socket.emit("error:msg", "Failed to join room");
      }
    });

    socket.on("disconnect", () => {
      if (!internalRoomId) return;
      const pmap = roomPresence.get(internalRoomId);
      if (pmap) {
        pmap.delete(socket.id);
        if (pmap.size === 0) roomPresence.delete(internalRoomId);
      }
      broadcastPresence(io, internalRoomId);
    });

    socket.on("chat:send", async (roomKey, text) => {
      const trimmed = text.trim().slice(0, 1000);
      if (!trimmed || roomKey !== joinedRoom || !internalRoomId) return;
      const msg = await prisma.chatMessage.create({
        data: { roomId: internalRoomId, name: displayName, text: trimmed },
      });
      const dto: ChatMessageDTO = {
        id: msg.id,
        name: msg.name,
        text: msg.text,
        sentAt: msg.sentAt.getTime(),
      };
      io.to(internalRoomId).emit("chat:new", dto);
    });

    socket.on("queue:add", async (roomKey, trackId) => {
      if (roomKey !== joinedRoom || !internalRoomId) return;
      const quota = isAdmin ? null : consumeQuota(displayName, 1);
      if (quota && quota.allowed === 0) {
        socket.emit("quota:status", {
          remaining5m: quota.remaining5m,
          remaining1h: quota.remaining1h,
          nextAvailableMs: quota.nextAvailableMs,
          addedCount: 0,
          requestedCount: 1,
        });
        return;
      }
      try {
        const song = await getSong(trackId);
        const last = await prisma.queueItem.findFirst({
          where: { roomId: internalRoomId },
          orderBy: { position: "desc" },
        });
        await prisma.queueItem.create({
          data: {
            roomId: internalRoomId,
            trackId: song.id,
            title: song.title,
            artist: song.artist,
            album: song.album,
            duration: song.duration,
            coverArt: song.coverArt ?? null,
            addedBy: displayName,
            position: (last?.position ?? -1) + 1,
          },
        });
        const room = await prisma.room.findUniqueOrThrow({ where: { id: internalRoomId } });
        if (!room.currentTrackId) {
          await startNextTrack(io, internalRoomId);
        } else {
          io.to(internalRoomId).emit("queue:update", await buildQueue(internalRoomId));
        }
        if (quota) {
          socket.emit("quota:status", {
            remaining5m: quota.remaining5m,
            remaining1h: quota.remaining1h,
            nextAvailableMs: quota.nextAvailableMs,
            addedCount: 1,
            requestedCount: 1,
          });
        }
      } catch (e) {
        console.error("queue:add failed", e);
        socket.emit("error:msg", "Failed to add track");
      }
    });

    socket.on("queue:addPlaylist", async (roomKey, playlistId) => {
      if (roomKey !== joinedRoom || !internalRoomId) return;
      try {
        const pl = await getPlaylist(playlistId);
        if (pl.entry.length === 0) return;
        const quota = isAdmin ? null : consumeQuota(displayName, pl.entry.length);
        const toAdd = quota ? pl.entry.slice(0, quota.allowed) : pl.entry;
        if (toAdd.length > 0) {
          const last = await prisma.queueItem.findFirst({
            where: { roomId: internalRoomId },
            orderBy: { position: "desc" },
          });
          let pos = (last?.position ?? -1) + 1;
          await prisma.queueItem.createMany({
            data: toAdd.map((s) => ({
              roomId: internalRoomId!,
              trackId: s.id,
              title: s.title,
              artist: s.artist,
              album: s.album,
              duration: s.duration,
              coverArt: s.coverArt ?? null,
              addedBy: displayName,
              position: pos++,
            })),
          });
          const room = await prisma.room.findUniqueOrThrow({ where: { id: internalRoomId } });
          if (!room.currentTrackId) {
            await startNextTrack(io, internalRoomId);
          } else {
            io.to(internalRoomId).emit("queue:update", await buildQueue(internalRoomId));
          }
        }
        if (quota) {
          socket.emit("quota:status", {
            remaining5m: quota.remaining5m,
            remaining1h: quota.remaining1h,
            nextAvailableMs: quota.nextAvailableMs,
            addedCount: toAdd.length,
            requestedCount: pl.entry.length,
          });
        }
      } catch (e) {
        console.error("queue:addPlaylist failed", e);
        socket.emit("error:msg", "Failed to add playlist");
      }
    });

    socket.on("queue:remove", async (roomKey, queueItemId) => {
      if (roomKey !== joinedRoom || !internalRoomId) return;
      await prisma.queueItem.deleteMany({ where: { id: queueItemId, roomId: internalRoomId } });
      io.to(internalRoomId).emit("queue:update", await buildQueue(internalRoomId));
    });

    socket.on("playback:pause", async (roomKey) => {
      if (roomKey !== joinedRoom || !internalRoomId) return;
      await pauseRoom(io, internalRoomId);
    });

    socket.on("playback:resume", async (roomKey) => {
      if (roomKey !== joinedRoom || !internalRoomId) return;
      await resumeRoom(io, internalRoomId);
    });

    socket.on("playback:skip", async (roomKey) => {
      if (roomKey !== joinedRoom || !internalRoomId) return;
      await startNextTrack(io, internalRoomId);
    });

    socket.on("playback:trackEnded", async (roomKey, trackId) => {
      if (roomKey !== joinedRoom || !internalRoomId) return;
      const room = await prisma.room.findUnique({ where: { id: internalRoomId } });
      if (room?.currentTrackId === trackId) {
        await startNextTrack(io, internalRoomId);
      }
    });

    let lastHeartAt = 0;
    socket.on("react:heart", (roomKey) => {
      if (roomKey !== joinedRoom || !internalRoomId) return;
      const now = Date.now();
      if (now - lastHeartAt < 250) return;
      lastHeartAt = now;
      io.to(internalRoomId).emit("react:heart", displayName);
    });

    socket.on("user:rename", (roomKey, newName, password) => {
      if (roomKey !== joinedRoom || !internalRoomId) return;
      const cleaned = (newName ?? "").trim().slice(0, 32) || "guest";
      if (isAdminName(cleaned)) {
        if (!validateAdmin(cleaned, password)) {
          socket.emit("auth:fail", password ? "wrongPassword" : "needsPassword");
          return;
        }
        isAdmin = true;
      } else {
        isAdmin = false;
      }
      if (cleaned === displayName) return;
      displayName = cleaned;
      const pmap = roomPresence.get(internalRoomId);
      if (pmap) pmap.set(socket.id, cleaned);
      broadcastPresence(io, internalRoomId);
    });
  });

  httpServer.listen(port, async () => {
    console.log(`> navidisco ready on http://localhost:${port}`);
    await rearmTimersOnBoot(io);
  });
});

// On server boot, find rooms with a track in flight and reschedule the advance.
// Without this, restarting the dev server while a track was playing leaves
// the room "stuck" — DB says playing, but no timer to advance to the next.
async function rearmTimersOnBoot(io: IOServer) {
  const rooms = await prisma.room.findMany({
    where: { currentTrackId: { not: null }, currentPaused: false },
  });
  for (const room of rooms) {
    if (room.currentStartedAt == null || room.currentTrackId == null) continue;
    try {
      const song = await getSong(room.currentTrackId);
      const elapsedMs = Date.now() - Number(room.currentStartedAt);
      const remainingMs = song.duration * 1000 - elapsedMs;
      if (remainingMs <= 0) {
        await startNextTrack(io, room.id);
      } else {
        scheduleAdvance(room.id, remainingMs, () => {
          void startNextTrack(io, room.id);
        });
        console.log(`rearmed advance for room ${room.id} in ${remainingMs}ms`);
      }
    } catch (e) {
      console.error(`rearm failed for room ${room.id}`, e);
    }
  }
}
