// Types for play-server.cjs, for its test.
import type { LoadedSong, PlaySong, PlayState } from "../src/features/play/bridge";
import type { SongTab, TabRequest } from "../src/features/play/tab";

export class PlayServer {
  constructor(options: { url: string; cacheDir: string });
  state(): Promise<PlayState>;
  prepare(file: string): Promise<PlaySong>;
  cover(id: string): Promise<Buffer | null>;
  tab(id: string): Promise<SongTab>;
  writeTab(id: string, request: TabRequest): Promise<SongTab>;
  upload(filePath: string): Promise<PlaySong>;
  load(
    id: string,
    onProgress?: (progress: number) => void,
  ): Promise<{ song: LoadedSong["song"]; backing: Buffer; guitar: Buffer }>;
}

export function serverUrl(envFiles: string[]): string;
export const AUDIO_EXTENSIONS: string[];
