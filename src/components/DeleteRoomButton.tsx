"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export function DeleteRoomButton({
  roomKey,
  roomName,
}: {
  roomKey: string;
  roomName: string;
}) {
  const router = useRouter();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const name = (localStorage.getItem("navidisco:name") ?? "").trim().toLowerCase();
    const hasPassword = !!localStorage.getItem("navidisco:adminPassword");
    setShow(name === "discodave" && hasPassword);
  }, []);

  if (!show) return null;

  async function handle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm(`Delete "${roomName}" permanently? This removes the queue and chat history.`)) return;
    setBusy(true);
    try {
      const storedName = localStorage.getItem("navidisco:name") ?? "";
      const storedPassword = localStorage.getItem("navidisco:adminPassword") ?? "";
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomKey)}`, {
        method: "DELETE",
        headers: {
          "x-navidisco-name": storedName,
          "x-navidisco-password": storedPassword,
        },
      });
      if (res.ok) {
        router.refresh();
        return;
      }
      alert("Failed to delete room");
    } catch {
      alert("Failed to delete room");
    }
    setBusy(false);
  }

  return (
    <button
      onClick={handle}
      disabled={busy}
      className="mr-3 shrink-0 rounded px-2 py-1 text-xs font-medium text-red-400 hover:bg-red-950/40 hover:text-red-300 disabled:opacity-50"
      aria-label={`Delete ${roomName}`}
    >
      {busy ? "..." : "Delete"}
    </button>
  );
}
