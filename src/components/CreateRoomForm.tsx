"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { randomName } from "@/lib/randomName";
import { authenticateName, persistAuth } from "@/lib/authClient";

export function CreateRoomForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [hostName, setHostName] = useState("");
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem("navidisco:name");
    setHostName(stored ?? randomName());
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !hostName.trim()) return;
    setBusy(true);
    setAuthError(null);
    try {
      const auth = await authenticateName(hostName.trim(), password || undefined);
      if (auth.kind === "needsPassword") {
        setNeedsPassword(true);
        setBusy(false);
        return;
      }
      if (auth.kind === "wrongPassword") {
        setNeedsPassword(true);
        setAuthError("Wrong password");
        setBusy(false);
        return;
      }
      if (auth.kind === "error") {
        setAuthError("Authentication failed");
        setBusy(false);
        return;
      }
      persistAuth(hostName.trim(), password || undefined, auth.admin);
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, hostName }),
      });
      const data = (await res.json()) as { id?: string };
      if (data.id) router.push(`/r/${data.id}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Room name"
        maxLength={60}
        className="rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-base outline-none focus:border-zinc-500 sm:text-sm"
      />
      <div className="flex gap-2">
        <input
          value={hostName}
          onChange={(e) => setHostName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          placeholder="Your name"
          maxLength={32}
          className="flex-1 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-base outline-none focus:border-zinc-500 sm:text-sm"
        />
        <button
          type="button"
          onClick={() => setHostName(randomName())}
          className="shrink-0 rounded-md border border-zinc-800 bg-zinc-900 px-3 text-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          aria-label="Try another name"
          title="Try another name"
        >
          ↻
        </button>
      </div>
      <button
        type="submit"
        disabled={busy}
        className="rounded-md bg-fuchsia-600 px-4 py-2.5 font-medium hover:bg-fuchsia-500 disabled:opacity-50"
      >
        {busy ? "Creating..." : "Create"}
      </button>
      {needsPassword && (
        <div className="sm:col-span-3">
          <label className="block text-sm text-zinc-400">Password</label>
          <input
            autoFocus
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-2 w-full rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-base outline-none focus:border-zinc-500 sm:text-sm"
          />
          {authError && <p className="mt-2 text-sm text-red-400">{authError}</p>}
        </div>
      )}
    </form>
  );
}
