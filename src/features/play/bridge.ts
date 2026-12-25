// Typed access to window.guitarBuddy.play (electron/preload.cjs). In a plain
// browser there is no bridge and the Play Along page says so.

import type { ListenRequest, SongTab, TabRequest } from "./tab";

export type SongStatus = "queued" | "working" | "ready" | "failed";

export interface PlaySong {
  id: string;
  file: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  status: SongStatus;
  /** 0..1 while working. */
  progress: number;
  error: string | null;
  tempo?: number | null;
  version?: number | null;
}

export interface LibraryItem {
  file: string;
  /** The id this file gets once it is prepared. */
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
}

export interface PlayState {
  songs: PlaySong[];
  library: LibraryItem[];
  /** True when the server cannot be reached and only songs saved on this PC are listed. */
  offline: boolean;
}

export interface LoadedSong {
  song: PlaySong & { beats?: number[] };
  backing: Uint8Array<ArrayBuffer>;
  guitar: Uint8Array<ArrayBuffer>;
}

export interface PlayBridge {
  state(): Promise<PlayState>;
  prepare(file: string): Promise<PlaySong>;
  /** The album cover (JPEG), or null without one. */
  cover(id: string): Promise<Uint8Array<ArrayBuffer> | null>;
  /** Asks for a file and sends it to the server; null when the dialog was closed. */
  upload(): Promise<PlaySong | null>;
  load(id: string): Promise<LoadedSong>;
  /** The tab written so far and the running job; the copy on this PC when the server is off. */
  tab(id: string): Promise<SongTab>;
  /** Asks the server to listen to one part, or to write its tab as well. */
  requestTab(id: string, request: TabRequest | ListenRequest): Promise<SongTab>;
  onProgress(callback: (id: string, progress: number) => void): () => void;
}

export const playBridge: PlayBridge | undefined = typeof window === "undefined" ? undefined : window.guitarBuddy?.play;
