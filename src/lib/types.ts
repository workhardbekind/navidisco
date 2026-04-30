export type QueueItemDTO = {
  id: string;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverArt: string | null;
  addedBy: string;
  position: number;
};

export type ChatMessageDTO = {
  id: string;
  name: string;
  text: string;
  sentAt: number;
};

export type PlaybackState = {
  trackId: string | null;
  title: string | null;
  artist: string | null;
  album: string | null;
  duration: number;
  coverArt: string | null;
  startedAt: number | null;
  paused: boolean;
  pausedAt: number | null;
  serverNow: number;
};

export type RoomState = {
  id: string;
  name: string;
  hostName: string;
  playback: PlaybackState;
  queue: QueueItemDTO[];
  messages: ChatMessageDTO[];
};

export type ClientToServer = {
  "room:join": (roomId: string, name: string, password?: string) => void;
  "chat:send": (roomId: string, text: string) => void;
  "queue:add": (roomId: string, trackId: string) => void;
  "queue:addPlaylist": (roomId: string, playlistId: string) => void;
  "queue:remove": (roomId: string, queueItemId: string) => void;
  "playback:pause": (roomId: string) => void;
  "playback:resume": (roomId: string) => void;
  "playback:skip": (roomId: string) => void;
  "playback:trackEnded": (roomId: string, trackId: string) => void;
  "react:heart": (roomId: string) => void;
  "user:rename": (roomId: string, newName: string, password?: string) => void;
};

export type QuotaStatusDTO = {
  remaining5m: number;
  remaining1h: number;
  nextAvailableMs: number;
  addedCount: number;
  requestedCount: number;
};

export type ServerToClient = {
  "room:state": (state: RoomState) => void;
  "playback:update": (state: PlaybackState) => void;
  "queue:update": (queue: QueueItemDTO[]) => void;
  "chat:new": (msg: ChatMessageDTO) => void;
  "error:msg": (text: string) => void;
  "quota:status": (status: QuotaStatusDTO) => void;
  "presence:update": (names: string[]) => void;
  "react:heart": (sender: string) => void;
  "auth:fail": (reason: "needsPassword" | "wrongPassword") => void;
};
