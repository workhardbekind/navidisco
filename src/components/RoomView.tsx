"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type {
  ChatMessageDTO,
  PlaybackState,
  QueueItemDTO,
  QuotaStatusDTO,
  RoomState,
} from "@/lib/types";
import { randomName } from "@/lib/randomName";
import {
  authenticateName,
  clearAdminPassword,
  getStoredAdminPassword,
  persistAuth,
} from "@/lib/authClient";

type SearchHit = {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverArt: string | null;
};

type Heart = {
  id: number;
  x: number;
  delay: number;
  duration: number;
  size: number;
  drift: number;
};

const DRIFT_TOLERANCE_S = 0.6;

export function RoomView({
  roomId,
  initialName,
}: {
  roomId: string;
  initialName: string;
}) {
  const [name, setName] = useState<string | null>(null);
  const [showNamePrompt, setShowNamePrompt] = useState(false);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const stored = localStorage.getItem("navidisco:name");
    if (stored) setName(stored);
    else setShowNamePrompt(true);
  }, []);

  async function handleNameSubmit(n: string, p?: string) {
    const r = await authenticateName(n, p);
    if (r.kind === "needsPassword") {
      setNeedsPassword(true);
      setAuthError(null);
      return;
    }
    if (r.kind === "wrongPassword") {
      setNeedsPassword(true);
      setAuthError("Wrong password");
      return;
    }
    if (r.kind === "error") {
      setAuthError("Authentication failed");
      return;
    }
    persistAuth(n, p, r.admin);
    setName(n);
    setShowNamePrompt(false);
    setNeedsPassword(false);
    setAuthError(null);
  }

  if (showNamePrompt || !name) {
    return (
      <NamePrompt
        needsPassword={needsPassword}
        authError={authError}
        onSubmit={handleNameSubmit}
      />
    );
  }

  return (
    <ConnectedRoom
      roomId={roomId}
      initialName={initialName}
      userName={name}
      onChangeName={setName}
    />
  );
}

function NamePrompt({
  onSubmit,
  needsPassword,
  authError,
  initialName,
}: {
  onSubmit: (name: string, password?: string) => void | Promise<void>;
  needsPassword: boolean;
  authError: string | null;
  initialName?: string;
}) {
  const [v, setV] = useState(initialName ?? "");
  const [pw, setPw] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!initialName) setV(randomName());
  }, [initialName]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-6">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const trimmed = v.trim().slice(0, 32);
          if (!trimmed) return;
          setSubmitting(true);
          await onSubmit(trimmed, pw || undefined);
          setSubmitting(false);
        }}
        className="w-full max-w-sm rounded-lg border border-zinc-800 bg-zinc-900 p-6"
      >
        <label className="block text-sm text-zinc-400">Pick a display name</label>
        {!needsPassword && (
          <p className="mt-1 text-xs text-zinc-500">Or hit Enter to roll with this one.</p>
        )}
        <div className="mt-3 flex gap-2">
          <input
            autoFocus={!needsPassword}
            value={v}
            onChange={(e) => setV(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            maxLength={32}
            className="flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-base outline-none focus:border-zinc-500 sm:text-sm"
          />
          <button
            type="button"
            onClick={() => setV(randomName())}
            className="shrink-0 rounded-md border border-zinc-800 bg-zinc-950 px-3 text-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
            aria-label="Try another name"
            title="Try another name"
          >
            ↻
          </button>
        </div>
        {needsPassword && (
          <>
            <label className="mt-4 block text-sm text-zinc-400">Password</label>
            <input
              autoFocus
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              className="mt-2 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-base outline-none focus:border-zinc-500 sm:text-sm"
            />
          </>
        )}
        {authError && (
          <p className="mt-3 text-sm text-red-400">{authError}</p>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="mt-4 w-full rounded-md bg-fuchsia-600 px-4 py-2 font-medium hover:bg-fuchsia-500 disabled:opacity-50"
        >
          {submitting ? "..." : "Enter room"}
        </button>
      </form>
    </div>
  );
}

function ConnectedRoom({
  roomId,
  initialName,
  userName,
  onChangeName,
}: {
  roomId: string;
  initialName: string;
  userName: string;
  onChangeName: (name: string) => void;
}) {
  const [state, setState] = useState<RoomState | null>(null);
  const [showSearch, setShowSearch] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);
  const [copied, setCopied] = useState(false);
  const [mobileTab, setMobileTab] = useState<"queue" | "chat">("queue");
  const [quota, setQuota] = useState<QuotaStatusDTO | null>(null);
  const [quotaToast, setQuotaToast] = useState<{ message: string; until: number } | null>(null);
  const [presence, setPresence] = useState<string[]>([]);
  const [editingName, setEditingName] = useState(false);
  const [renameNeedsPassword, setRenameNeedsPassword] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [hearts, setHearts] = useState<Heart[]>([]);

  useEffect(() => {
    const v = localStorage.getItem("navidisco:volume");
    if (v !== null) {
      const n = parseFloat(v);
      if (Number.isFinite(n)) setVolume(Math.min(1, Math.max(0, n)));
    }
    setMuted(localStorage.getItem("navidisco:muted") === "1");
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
  }, [volume, muted]);
  const socketRef = useRef<Socket | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clockOffsetRef = useRef(0);
  const currentTrackIdRef = useRef<string | null>(null);

  useEffect(() => {
    const s = io({ path: "/socket.io" });
    socketRef.current = s;
    s.on("connect", () => s.emit("room:join", roomId, userName, getStoredAdminPassword()));
    s.on("auth:fail", () => {
      clearAdminPassword();
      localStorage.removeItem("navidisco:name");
      window.location.reload();
    });
    s.on("room:state", (rs: RoomState) => {
      clockOffsetRef.current = rs.playback.serverNow - Date.now();
      setState(rs);
    });
    s.on("playback:update", (pb: PlaybackState) => {
      clockOffsetRef.current = pb.serverNow - Date.now();
      setState((prev) => (prev ? { ...prev, playback: pb } : prev));
    });
    s.on("queue:update", (queue: QueueItemDTO[]) => {
      setState((prev) => (prev ? { ...prev, queue } : prev));
    });
    s.on("chat:new", (msg: ChatMessageDTO) => {
      setState((prev) =>
        prev ? { ...prev, messages: [...prev.messages, msg].slice(-200) } : prev,
      );
    });
    s.on("presence:update", (names: string[]) => {
      setPresence(names);
    });
    s.on("react:heart", () => {
      const burst: Heart[] = Array.from({ length: 16 }, () => ({
        id: Math.random(),
        x: Math.random() * 100,
        delay: Math.random() * 500,
        duration: 2400 + Math.random() * 1400,
        size: 1.2 + Math.random() * 1.6,
        drift: (Math.random() - 0.5) * 160,
      }));
      setHearts((prev) => [...prev, ...burst]);
      const ids = new Set(burst.map((h) => h.id));
      setTimeout(() => {
        setHearts((prev) => prev.filter((h) => !ids.has(h.id)));
      }, 5000);
    });
    s.on("quota:status", (q: QuotaStatusDTO) => {
      setQuota(q);
      if (q.addedCount < q.requestedCount) {
        const message =
          q.addedCount === 0
            ? "Whoa there — slow down. Try again in"
            : `Only ${q.addedCount} of ${q.requestedCount} added. Try again in`;
        setQuotaToast({
          message,
          until: Date.now() + Math.max(q.nextAvailableMs, 1000),
        });
      }
    });
    return () => {
      s.disconnect();
    };
  }, [roomId, userName]);

  // Keep <audio> in sync with server playback state.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !state) return;
    const pb = state.playback;
    if (!pb.trackId) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      currentTrackIdRef.current = null;
      return;
    }
    if (currentTrackIdRef.current !== pb.trackId) {
      currentTrackIdRef.current = pb.trackId;
      audio.src = `/api/stream/${encodeURIComponent(pb.trackId)}`;
      audio.load();
    }
    if (pb.paused) {
      audio.pause();
    } else if (pb.startedAt != null) {
      const target = (Date.now() + clockOffsetRef.current - pb.startedAt) / 1000;
      if (Number.isFinite(target) && Math.abs(audio.currentTime - target) > DRIFT_TOLERANCE_S) {
        try {
          audio.currentTime = Math.max(0, target);
        } catch {}
      }
      const p = audio.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => setNeedsTap(true));
      }
    }
  }, [state]);

  const send = useCallback(
    <K extends "chat:send" | "queue:add" | "queue:addPlaylist" | "queue:remove" | "playback:pause" | "playback:resume" | "playback:skip" | "playback:trackEnded" | "react:heart" | "user:rename">(
      ev: K,
      ...args: unknown[]
    ) => {
      socketRef.current?.emit(ev, roomId, ...args);
    },
    [roomId],
  );

  // Surface playback to the OS via the Media Session API: lock screen, Bluetooth
  // controls, AirPods clicks, etc. all light up.
  useEffect(() => {
    if (typeof window === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const pb = state?.playback;
    if (!pb || !pb.trackId) {
      ms.metadata = null;
      ms.playbackState = "none";
      return;
    }
    const artwork = pb.coverArt
      ? [
          {
            src: new URL(pb.coverArt, window.location.origin).toString(),
            sizes: "512x512",
            type: "image/webp",
          },
        ]
      : [];
    ms.metadata = new MediaMetadata({
      title: pb.title ?? "",
      artist: pb.artist ?? "",
      album: pb.album ?? "",
      artwork,
    });
    ms.playbackState = pb.paused ? "paused" : "playing";
    if (pb.duration > 0 && pb.startedAt != null) {
      const target =
        (Date.now() + clockOffsetRef.current - pb.startedAt) / 1000;
      try {
        ms.setPositionState({
          duration: pb.duration,
          playbackRate: 1,
          position: Math.max(0, Math.min(pb.duration, target)),
        });
      } catch {}
    }
  }, [state?.playback]);

  // Wire OS-level transport controls (play/pause/next) to the room.
  useEffect(() => {
    if (typeof window === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    ms.setActionHandler("play", () => send("playback:resume"));
    ms.setActionHandler("pause", () => send("playback:pause"));
    ms.setActionHandler("nexttrack", () => {
      optimisticAdvanceRef.current();
      send("playback:skip");
    });
    ms.setActionHandler("previoustrack", null);
    ms.setActionHandler("seekto", null);
    return () => {
      ms.setActionHandler("play", null);
      ms.setActionHandler("pause", null);
      ms.setActionHandler("nexttrack", null);
    };
  }, [send]);

  // Periodic drift correction + watchdog to re-kick audio that got paused
  // by the mobile browser (screen lock, audio focus loss, buffer stall).
  useEffect(() => {
    const t = setInterval(() => {
      const audio = audioRef.current;
      const pb = state?.playback;
      if (!audio || !pb || !pb.trackId || pb.paused || pb.startedAt == null) return;
      const target = (Date.now() + clockOffsetRef.current - pb.startedAt) / 1000;
      if (Number.isFinite(target) && Math.abs(audio.currentTime - target) > DRIFT_TOLERANCE_S) {
        try {
          audio.currentTime = Math.max(0, target);
        } catch {}
      }
      if (audio.paused || audio.ended) {
        audio.play().catch(() => {});
      }
    }, 3000);
    return () => clearInterval(t);
  }, [state]);

  // When the tab becomes visible again (phone unlocks, app foregrounds),
  // mobile browsers often have suspended audio. Re-load the stream and
  // re-seek to the server's expected position.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState !== "visible") return;
      const audio = audioRef.current;
      const pb = state?.playback;
      if (!audio || !pb?.trackId || pb.paused) return;
      if (audio.paused || audio.ended || audio.error) {
        audio.load();
        const onReady = () => {
          if (pb.startedAt != null) {
            const target =
              (Date.now() + clockOffsetRef.current - pb.startedAt) / 1000;
            try {
              audio.currentTime = Math.max(0, target);
            } catch {}
          }
          audio.play().catch(() => {});
          audio.removeEventListener("loadedmetadata", onReady);
        };
        audio.addEventListener("loadedmetadata", onReady);
      }
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [state]);

  // Optimistic local advance to the next queued track, captured in a ref so
  // it's callable from event handlers without re-binding them. This is what
  // keeps iOS audio alive across track changes — the source swap and play()
  // happen inside the original gesture/event tick (audio.ended or Media
  // Session nexttrack) instead of waiting for a server round-trip.
  const optimisticAdvanceRef = useRef<() => void>(() => {});
  useEffect(() => {
    optimisticAdvanceRef.current = () => {
      const audio = audioRef.current;
      const next = state?.queue[0];
      if (!audio || !next) return;
      currentTrackIdRef.current = next.trackId;
      audio.src = `/api/stream/${encodeURIComponent(next.trackId)}`;
      const p = audio.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    };
  }, [state?.queue]);

  const tapToStart = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.play().then(() => setNeedsTap(false)).catch(() => {});
  }, []);

  return (
    <main className="mx-auto w-full max-w-6xl px-3 py-3 sm:px-4 sm:py-6">
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-4 sm:space-y-6">
          <header className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-xl font-semibold sm:text-2xl">
                {state?.name ?? initialName}
              </h1>
              <p className="truncate text-xs text-zinc-500 sm:text-sm">
                hosted by {state?.hostName ?? "—"} · you are{" "}
                <button
                  type="button"
                  onClick={() => {
                    setRenameNeedsPassword(false);
                    setRenameError(null);
                    setEditingName(true);
                  }}
                  className="text-zinc-300 underline decoration-dotted underline-offset-2 hover:text-fuchsia-300"
                >
                  {userName}
                </button>
                <QuotaInline quota={quota} />
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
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
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(window.location.href);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  } catch {}
                }}
                className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-medium hover:bg-zinc-800 sm:px-4"
                aria-label="Share link"
              >
                {copied ? "Copied!" : <span><span className="sm:hidden">Share</span><span className="hidden sm:inline">Share link</span></span>}
              </button>
              <button
                onClick={() => setShowSearch(true)}
                className="rounded-md bg-fuchsia-600 px-3 py-2 text-sm font-medium hover:bg-fuchsia-500 sm:px-4"
                aria-label="Add track"
              >
                <span className="sm:hidden">+ Add</span>
                <span className="hidden sm:inline">+ Add track</span>
              </button>
            </div>
          </header>

          <NowPlaying
            playback={state?.playback}
            onPause={() => send("playback:pause")}
            onResume={() => send("playback:resume")}
            onSkip={() => send("playback:skip")}
            onHeart={() => send("react:heart")}
            clockOffset={clockOffsetRef.current}
            volume={volume}
            muted={muted}
            onVolumeChange={(v) => {
              setVolume(v);
              localStorage.setItem("navidisco:volume", String(v));
              if (v > 0 && muted) {
                setMuted(false);
                localStorage.setItem("navidisco:muted", "0");
              }
            }}
            onToggleMute={() => {
              const next = !muted;
              setMuted(next);
              localStorage.setItem("navidisco:muted", next ? "1" : "0");
            }}
          />

          <div className="lg:hidden">
            <div className="flex gap-1 rounded-md bg-zinc-900 p-1 text-sm">
              <button
                onClick={() => setMobileTab("queue")}
                className={`flex-1 rounded px-3 py-2 ${
                  mobileTab === "queue"
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Queue ({state?.queue.length ?? 0})
              </button>
              <button
                onClick={() => setMobileTab("chat")}
                className={`flex-1 rounded px-3 py-2 ${
                  mobileTab === "chat"
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Chat ({state?.messages.length ?? 0})
              </button>
            </div>
          </div>

          <div className={mobileTab === "chat" ? "hidden lg:block" : ""}>
            <Queue
              queue={state?.queue ?? []}
              onRemove={(id) => send("queue:remove", id)}
            />
          </div>
        </div>

        <div className={mobileTab === "queue" ? "hidden lg:block" : ""}>
          <Chat
            messages={state?.messages ?? []}
            presence={presence}
            currentUser={userName}
            onSend={(text) => send("chat:send", text)}
          />
        </div>
      </div>

      <audio
        ref={audioRef}
        preload="auto"
        onEnded={() => {
          const tid = currentTrackIdRef.current;
          // Swap to the next queued track inside the same event tick so the
          // browser keeps audio focus (critical for iOS lock-screen playback).
          optimisticAdvanceRef.current();
          if (tid) send("playback:trackEnded", tid);
        }}
        onError={() => {
          const audio = audioRef.current;
          const pb = state?.playback;
          if (!audio || !pb?.trackId) return;
          // Try to recover from a network/buffer failure once.
          setTimeout(() => {
            audio.load();
            audio.play().catch(() => {});
          }, 1000);
        }}
      />

      <HeartFlood hearts={hearts} />

      {needsTap && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70">
          <button
            onClick={tapToStart}
            className="rounded-lg bg-fuchsia-600 px-6 py-4 text-lg font-medium hover:bg-fuchsia-500"
          >
            ▶ Tap to listen
          </button>
        </div>
      )}

      {quotaToast && (
        <QuotaToast
          message={quotaToast.message}
          until={quotaToast.until}
          onDismiss={() => setQuotaToast(null)}
        />
      )}

      {editingName && (
        <RenameModal
          currentName={userName}
          needsPassword={renameNeedsPassword}
          authError={renameError}
          onClose={() => {
            setEditingName(false);
            setRenameNeedsPassword(false);
            setRenameError(null);
          }}
          onSubmit={async (newName, newPassword) => {
            const r = await authenticateName(newName, newPassword);
            if (r.kind === "needsPassword") {
              setRenameNeedsPassword(true);
              setRenameError(null);
              return;
            }
            if (r.kind === "wrongPassword") {
              setRenameNeedsPassword(true);
              setRenameError("Wrong password");
              return;
            }
            if (r.kind === "error") {
              setRenameError("Authentication failed");
              return;
            }
            persistAuth(newName, newPassword, r.admin);
            send("user:rename", newName, newPassword);
            onChangeName(newName);
            setEditingName(false);
            setRenameNeedsPassword(false);
            setRenameError(null);
          }}
        />
      )}

      {showSearch && (
        <SearchModal
          onClose={() => setShowSearch(false)}
          onPickTrack={(trackId) => {
            send("queue:add", trackId);
            setShowSearch(false);
          }}
          onPickPlaylist={(playlistId) => {
            send("queue:addPlaylist", playlistId);
            setShowSearch(false);
          }}
        />
      )}
    </main>
  );
}

function NowPlaying({
  playback,
  onPause,
  onResume,
  onSkip,
  onHeart,
  clockOffset,
  volume,
  muted,
  onVolumeChange,
  onToggleMute,
}: {
  playback?: PlaybackState;
  onPause: () => void;
  onResume: () => void;
  onSkip: () => void;
  onHeart: () => void;
  clockOffset: number;
  volume: number;
  muted: boolean;
  onVolumeChange: (v: number) => void;
  onToggleMute: () => void;
}) {
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);

  const elapsedS =
    playback?.trackId && playback.startedAt != null
      ? Math.max(
          0,
          Math.min(
            playback.duration,
            (playback.paused && playback.pausedAt != null
              ? playback.pausedAt - playback.startedAt
              : Date.now() + clockOffset - playback.startedAt) / 1000,
          ),
        )
      : 0;

  const pct = playback?.duration ? (elapsedS / playback.duration) * 100 : 0;

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
      {playback?.trackId ? (
        <div className="flex gap-4 sm:gap-5">
          {playback.coverArt ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={playback.coverArt}
              alt=""
              className="h-24 w-24 shrink-0 rounded-md object-cover sm:h-32 sm:w-32"
            />
          ) : (
            <div className="h-24 w-24 shrink-0 rounded-md bg-zinc-800 sm:h-32 sm:w-32" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs uppercase tracking-wider text-fuchsia-400 sm:text-sm">
              {playback.paused ? "Paused" : "Now playing"}
            </p>
            <h2 className="mt-1 truncate text-lg font-semibold sm:text-xl">
              {playback.title}
            </h2>
            <p className="truncate text-sm text-zinc-400">
              {playback.artist} — {playback.album}
            </p>
            <div className="mt-3 h-1 rounded bg-zinc-800 sm:mt-4">
              <div
                className="h-1 rounded bg-fuchsia-500"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="mt-1 flex justify-between text-xs text-zinc-500">
              <span>{fmt(elapsedS)}</span>
              <span>{fmt(playback.duration)}</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 sm:mt-4">
              <button
                onClick={playback.paused ? onResume : onPause}
                className="flex-1 rounded-md bg-zinc-800 px-3 py-2.5 text-sm font-medium hover:bg-zinc-700 sm:flex-none sm:py-1.5"
              >
                {playback.paused ? "Resume" : "Pause"}
              </button>
              <button
                onClick={onSkip}
                className="flex-1 rounded-md bg-zinc-800 px-3 py-2.5 text-sm font-medium hover:bg-zinc-700 sm:flex-none sm:py-1.5"
              >
                Skip
              </button>
              <button
                onClick={onHeart}
                className="flex shrink-0 items-center justify-center rounded-md bg-zinc-800 px-3 py-2 text-pink-400 hover:bg-zinc-700 hover:text-pink-300 sm:py-1.5"
                aria-label="Send heart"
                title="Send heart to the room"
              >
                <HeartIcon className="h-5 w-5" />
              </button>
              <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
                <button
                  onClick={onToggleMute}
                  className="shrink-0 rounded-md bg-zinc-800 px-3 py-2 text-sm font-medium hover:bg-zinc-700 sm:py-1.5"
                  aria-label={muted ? "Unmute" : "Mute"}
                >
                  {muted ? "Unmute" : "Mute"}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={muted ? 0 : volume}
                  onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                  className="navidisco-volume w-full accent-fuchsia-500 sm:w-32"
                  aria-label="Volume"
                />
              </div>
            </div>
          </div>
        </div>
      ) : (
        <p className="text-zinc-500">Queue is empty. Add a track to start.</p>
      )}
    </section>
  );
}

function Queue({
  queue,
  onRemove,
}: {
  queue: QueueItemDTO[];
  onRemove: (id: string) => void;
}) {
  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900">
      <header className="border-b border-zinc-800 px-4 py-3 text-sm font-medium text-zinc-300 sm:px-5">
        Up next ({queue.length})
      </header>
      {queue.length === 0 ? (
        <p className="px-4 py-4 text-zinc-500 sm:px-5">Nothing queued.</p>
      ) : (
        <ul className="divide-y divide-zinc-800">
          {queue.map((q) => (
            <li key={q.id} className="flex items-center gap-3 px-3 py-3 sm:px-5">
              {q.coverArt ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={q.coverArt} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
              ) : (
                <div className="h-10 w-10 shrink-0 rounded bg-zinc-800" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium sm:text-base">{q.title}</p>
                <p className="truncate text-xs text-zinc-500 sm:text-sm">
                  {q.artist} · {q.addedBy}
                </p>
              </div>
              <span className="hidden text-xs text-zinc-500 sm:inline">
                {fmt(q.duration)}
              </span>
              <button
                onClick={() => onRemove(q.id)}
                className="-mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                aria-label="Remove from queue"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Chat({
  messages,
  presence,
  currentUser,
  onSend,
}: {
  messages: ChatMessageDTO[];
  presence: string[];
  currentUser: string;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  return (
    <aside className="flex h-[65vh] flex-col rounded-lg border border-zinc-800 bg-zinc-900 lg:h-auto lg:max-h-[calc(100vh-3rem)] lg:min-h-[500px]">
      <header className="border-b border-zinc-800 px-4 py-3 text-sm">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="hidden font-medium text-zinc-300 lg:inline">Chat</span>
          <span className="flex items-center gap-1.5 text-xs text-zinc-500">
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
            {presence.length} listening
          </span>
          <PresenceList presence={presence} currentUser={currentUser} />
        </div>
      </header>
      <div ref={scrollRef} className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {messages.length === 0 ? (
          <p className="text-sm text-zinc-500">Say hi.</p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="text-sm leading-snug">
              <span className="font-medium text-fuchsia-300">{m.name}</span>{" "}
              <span className="text-zinc-200">{m.text}</span>
            </div>
          ))
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          onSend(text);
          setText("");
        }}
        className="border-t border-zinc-800 p-2 sm:p-3"
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Type a message"
          maxLength={1000}
          className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-base outline-none focus:border-zinc-500 sm:text-sm"
        />
      </form>
    </aside>
  );
}

type PlaylistSummary = {
  id: string;
  name: string;
  songCount: number;
  duration: number;
  owner: string | null;
  coverArt: string | null;
};

function SearchModal({
  onClose,
  onPickTrack,
  onPickPlaylist,
}: {
  onClose: () => void;
  onPickTrack: (trackId: string) => void;
  onPickPlaylist: (playlistId: string) => void;
}) {
  const [tab, setTab] = useState<"tracks" | "playlists">("tracks");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [playlists, setPlaylists] = useState<PlaylistSummary[] | null>(null);

  useEffect(() => {
    if (tab !== "tracks" || !q.trim()) {
      setResults([]);
      return;
    }
    const ctl = new AbortController();
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, {
          signal: ctl.signal,
        });
        const data = (await res.json()) as SearchHit[];
        setResults(Array.isArray(data) ? data : []);
      } catch {}
      setBusy(false);
    }, 250);
    return () => {
      ctl.abort();
      clearTimeout(t);
    };
  }, [q, tab]);

  useEffect(() => {
    if (tab !== "playlists" || playlists !== null) return;
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/playlists");
        const data = (await res.json()) as PlaylistSummary[];
        if (alive) setPlaylists(Array.isArray(data) ? data : []);
      } catch {
        if (alive) setPlaylists([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tab, playlists]);

  return (
    <div
      className="fixed inset-0 z-40 flex items-stretch justify-center bg-black/70 sm:items-start sm:p-4 sm:pt-20"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full flex-col bg-zinc-900 sm:h-auto sm:max-w-2xl sm:rounded-lg sm:border sm:border-zinc-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-zinc-800 p-3 sm:hidden">
          <button
            onClick={onClose}
            className="rounded-md px-2 py-2 text-zinc-400 hover:text-zinc-200"
            aria-label="Close"
          >
            ←
          </button>
          <span className="text-sm font-medium text-zinc-300">Add to queue</span>
        </div>
        <div className="flex flex-col p-3 sm:p-4">
          <div className="mb-3 flex gap-1 rounded-md bg-zinc-950 p-1 text-sm">
            <button
              onClick={() => setTab("tracks")}
              className={`flex-1 rounded px-3 py-2 ${
                tab === "tracks" ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Tracks
            </button>
            <button
              onClick={() => setTab("playlists")}
              className={`flex-1 rounded px-3 py-2 ${
                tab === "playlists" ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Playlists
            </button>
          </div>

          {tab === "tracks" && (
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search artists, albums, songs..."
              className="w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-base outline-none focus:border-zinc-500 sm:text-sm"
            />
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-1 pb-3 sm:max-h-[60vh] sm:px-4">
          {tab === "tracks" ? (
            <>
              {busy && <p className="px-3 py-2 text-sm text-zinc-500">Searching...</p>}
              {!busy && q && results.length === 0 && (
                <p className="px-3 py-2 text-sm text-zinc-500">No results.</p>
              )}
              <ul className="divide-y divide-zinc-800">
                {results.map((r) => (
                  <li key={r.id}>
                    <button
                      onClick={() => onPickTrack(r.id)}
                      className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-zinc-800 active:bg-zinc-800"
                    >
                      {r.coverArt ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={r.coverArt} alt="" className="h-11 w-11 shrink-0 rounded object-cover" />
                      ) : (
                        <div className="h-11 w-11 shrink-0 rounded bg-zinc-800" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{r.title}</p>
                        <p className="truncate text-xs text-zinc-500">
                          {r.artist} — {r.album}
                        </p>
                      </div>
                      <span className="text-xs text-zinc-500">{fmt(r.duration)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              {playlists === null && (
                <p className="px-3 py-2 text-sm text-zinc-500">Loading playlists...</p>
              )}
              {playlists !== null && playlists.length === 0 && (
                <p className="px-3 py-2 text-sm text-zinc-500">No public playlists found.</p>
              )}
              <ul className="divide-y divide-zinc-800">
                {(playlists ?? []).map((p) => (
                  <li key={p.id}>
                    <button
                      onClick={() => onPickPlaylist(p.id)}
                      className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-zinc-800 active:bg-zinc-800"
                    >
                      {p.coverArt ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.coverArt} alt="" className="h-11 w-11 shrink-0 rounded object-cover" />
                      ) : (
                        <div className="h-11 w-11 shrink-0 rounded bg-zinc-800" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{p.name}</p>
                        <p className="truncate text-xs text-zinc-500">
                          {p.songCount} tracks · {fmt(p.duration)}
                          {p.owner ? ` · by ${p.owner}` : ""}
                        </p>
                      </div>
                      <span className="text-xs text-zinc-500">Queue all</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

const PRESENCE_COLORS = [
  "bg-rose-600",
  "bg-amber-600",
  "bg-emerald-600",
  "bg-sky-600",
  "bg-violet-600",
  "bg-orange-600",
  "bg-teal-600",
  "bg-indigo-600",
];

function colorForName(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return PRESENCE_COLORS[Math.abs(h) % PRESENCE_COLORS.length];
}

function PresenceList({
  presence,
  currentUser,
}: {
  presence: string[];
  currentUser: string;
}) {
  if (presence.length === 0) return null;
  const currentLower = currentUser.trim().toLowerCase();
  const compact = presence.length > 4;

  return (
    <span className="flex flex-wrap gap-1 text-xs">
      {presence.map((n) => {
        const isMe = n.trim().toLowerCase() === currentLower;
        if (compact) {
          return (
            <span
              key={n}
              title={n}
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold uppercase text-white ${
                isMe ? "bg-fuchsia-600 ring-2 ring-fuchsia-300" : colorForName(n)
              }`}
            >
              {n.trim().slice(0, 1)}
            </span>
          );
        }
        return (
          <span
            key={n}
            className={
              isMe
                ? "rounded bg-fuchsia-900/50 px-1.5 py-0.5 text-fuchsia-200"
                : "rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300"
            }
          >
            {n}
          </span>
        );
      })}
    </span>
  );
}

function QuotaInline({ quota }: { quota: QuotaStatusDTO | null }) {
  if (!quota) return null;
  if (quota.remaining5m > 2 && quota.remaining1h > 5) return null;
  if (quota.remaining5m === 0) {
    return <span className="text-amber-400"> · queue limit reached</span>;
  }
  const tracksWord = quota.remaining5m === 1 ? "track" : "tracks";
  return (
    <span className="text-amber-400">
      {" "}
      · {quota.remaining5m} {tracksWord} left
    </span>
  );
}

function QuotaToast({
  message,
  until,
  onDismiss,
}: {
  message: string;
  until: number;
  onDismiss: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const remainingMs = Math.max(0, until - now);
  useEffect(() => {
    if (remainingMs <= 0) {
      const t = setTimeout(onDismiss, 800);
      return () => clearTimeout(t);
    }
  }, [remainingMs, onDismiss]);
  const totalSec = Math.ceil(remainingMs / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  const label = m > 0 ? `${m}:${s.toString().padStart(2, "0")}` : `${s}s`;
  return (
    <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 sm:bottom-6">
      <div className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-lg border border-amber-700/60 bg-amber-950/90 px-4 py-3 text-sm text-amber-100 shadow-lg backdrop-blur">
        {remainingMs > 0 ? (
          <span>
            {message} <span className="font-semibold tabular-nums">{label}</span>
          </span>
        ) : (
          <span>You can add more tracks now.</span>
        )}
        <button
          onClick={onDismiss}
          className="-mr-1 ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded text-amber-300 hover:bg-amber-900/60"
          aria-label="Dismiss"
        >
          ✕
        </button>
      </div>
    </div>
  );
}

function RenameModal({
  currentName,
  needsPassword,
  authError,
  onSubmit,
  onClose,
}: {
  currentName: string;
  needsPassword: boolean;
  authError: string | null;
  onSubmit: (name: string, password?: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const [v, setV] = useState(currentName);
  const [pw, setPw] = useState("");
  const [submitting, setSubmitting] = useState(false);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          const trimmed = v.trim().slice(0, 32);
          if (!trimmed) return;
          setSubmitting(true);
          await onSubmit(trimmed, pw || undefined);
          setSubmitting(false);
        }}
        className="w-full max-w-sm rounded-lg border border-zinc-800 bg-zinc-900 p-6"
      >
        <label className="block text-sm text-zinc-400">Change display name</label>
        <div className="mt-3 flex gap-2">
          <input
            autoFocus={!needsPassword}
            value={v}
            onChange={(e) => setV(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            maxLength={32}
            className="flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-base outline-none focus:border-zinc-500 sm:text-sm"
          />
          <button
            type="button"
            onClick={() => setV(randomName())}
            className="shrink-0 rounded-md border border-zinc-800 bg-zinc-950 px-3 text-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
            aria-label="Try another name"
            title="Try another name"
          >
            ↻
          </button>
        </div>
        {needsPassword && (
          <>
            <label className="mt-4 block text-sm text-zinc-400">Password</label>
            <input
              autoFocus
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              className="mt-2 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-base outline-none focus:border-zinc-500 sm:text-sm"
            />
          </>
        )}
        {authError && <p className="mt-3 text-sm text-red-400">{authError}</p>}
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-md border border-zinc-700 bg-zinc-800 px-4 py-2 font-medium hover:bg-zinc-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="flex-1 rounded-md bg-fuchsia-600 px-4 py-2 font-medium hover:bg-fuchsia-500 disabled:opacity-50"
          >
            {submitting ? "..." : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}

function HeartIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
    </svg>
  );
}

function HeartFlood({ hearts }: { hearts: Heart[] }) {
  return (
    <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden">
      {hearts.map((h) => (
        <div
          key={h.id}
          className="absolute -bottom-12 text-pink-500 drop-shadow-[0_2px_8px_rgba(236,72,153,0.5)]"
          style={
            {
              left: `${h.x}vw`,
              width: `${h.size}rem`,
              height: `${h.size}rem`,
              "--drift": `${h.drift}px`,
              animation: `navidisco-heart ${h.duration}ms ease-out ${h.delay}ms forwards`,
            } as React.CSSProperties
          }
        >
          <HeartIcon className="h-full w-full" />
        </div>
      ))}
    </div>
  );
}

function fmt(s: number) {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${r.toString().padStart(2, "0")}`;
}
