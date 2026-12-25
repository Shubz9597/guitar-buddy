import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PlayServer } from "../../../electron/play-server.cjs";

const AUDIO = { backing: Buffer.alloc(300_000, 1), guitar: Buffer.alloc(200_000, 2) };

describe("song server client", () => {
  let folder: string;
  let server: Server;
  let client: InstanceType<typeof PlayServer>;
  let version: number;
  let requests: string[];
  let cutOff: boolean;
  let received: Buffer;

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    requests.push(`${request.method} ${request.url}`);
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.headers["x-guitar-buddy"] !== "1") return json(403, { error: "no" });
    const song = { id: "song-1", title: "Song", status: "ready", version, beats: [1, 2] };
    if (request.url === "/api/state") return json(200, { songs: [song], library: [] });
    if (request.url === "/api/songs/song-1/song.json") return json(200, song);
    if (request.url === "/api/songs/song-1/tab.json") return json(200, { version: 3, parts: [{ start: 0, end: 9, notes: [] }], listened: [], job: { status: "working" } });
    if (request.url === "/api/songs/song-1/tab") {
      let body = "";
      for await (const chunk of request) body += String(chunk);
      return json(200, { version: 0, parts: [], job: { ...(JSON.parse(body) as object), status: "queued" } });
    }
    if (request.url?.startsWith("/api/uploads?name=")) {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      received = Buffer.concat(chunks);
      return json(200, { ...song, status: "queued", title: new URL(request.url, "http://x").searchParams.get("name") });
    }
    if (request.url === "/api/covers/song-1.jpg") return response.end("jpeg");
    const part = /^\/api\/songs\/song-1\/(backing|guitar)\.flac$/.exec(request.url ?? "")?.[1] as keyof typeof AUDIO | undefined;
    if (!part) return json(404, { error: "Unknown song." });
    response.writeHead(200, { "Content-Length": AUDIO[part].length });
    if (cutOff) {
      response.write(AUDIO[part].subarray(0, 1000));
      setTimeout(() => response.destroy(), 20);
    } else response.end(AUDIO[part]);
  };

  beforeEach(async () => {
    version = 5;
    requests = [];
    cutOff = false;
    folder = await mkdtemp(path.join(tmpdir(), "guitar-buddy-play-"));
    server = createServer((request, response) => void handle(request, response));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    client = new PlayServer({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, cacheDir: path.join(folder, "songs") });
  });

  const stopServer = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });

  afterEach(async () => {
    await stopServer();
    await rm(folder, { recursive: true, force: true });
  });

  it("downloads a song once, with progress, and plays it offline later", async () => {
    const progress: number[] = [];
    const first = await client.load("song-1", (value: number) => progress.push(value));
    expect(first.song.beats).toEqual([1, 2]);
    expect(first.backing.equals(AUDIO.backing) && first.guitar.equals(AUDIO.guitar)).toBe(true);
    expect(progress.at(-1)).toBe(1);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));

    requests = [];
    await client.load("song-1");
    expect(requests).toEqual(["GET /api/songs/song-1/song.json"]);

    await stopServer();
    expect(await client.state()).toMatchObject({ offline: true, library: [], songs: [{ id: "song-1", title: "Song" }] });
    expect((await client.load("song-1")).guitar.equals(AUDIO.guitar)).toBe(true);
  });

  it("replaces the saved audio when the song was made again", async () => {
    await client.load("song-1");
    version = 6;
    await client.load("song-1");
    expect((await readdir(path.join(folder, "songs", "song-1"))).sort()).toEqual(["backing-6.flac", "guitar-6.flac", "song.json"]);
  });

  it("never keeps half a download", async () => {
    cutOff = true;
    await expect(client.load("song-1")).rejects.toThrow(/interrupted/);
    await stopServer();
    expect((await client.state()).songs).toEqual([]);
  });

  it("keeps covers on this PC", async () => {
    expect(await client.cover("song-2")).toBeNull();
    expect((await client.cover("song-1"))?.toString()).toBe("jpeg");
    requests = [];
    expect((await client.cover("song-1"))?.toString()).toBe("jpeg");
    expect(requests).toEqual([]);
  });

  it("asks for a tab and keeps the written one on this PC", async () => {
    const request = { goal: "write", start: 1, end: 9, kind: "lead", tuning: "drop-d", channel: "both" } as const;
    expect((await client.requestTab("song-1", request)).job).toMatchObject({ ...request, status: "queued" });
    await expect(client.requestTab("../x", request)).rejects.toThrow("Unknown song");
    const written = await client.tab("song-1");
    expect(written).toMatchObject({ version: 3, job: { status: "working" } });

    await stopServer();
    expect(await client.tab("song-1")).toEqual({ version: 3, parts: written.parts, listened: [], job: null, offline: true });
    expect(await client.tab("song-2")).toEqual({ version: 0, parts: [], listened: [], job: null, offline: true });
  });

  it("uploads a file as it is", async () => {
    const file = path.join(folder, "Söng & more.mp3");
    const data = Buffer.from(Array.from({ length: 100_000 }, (_, i) => i % 251));
    await writeFile(file, data);
    expect(await client.upload(file)).toMatchObject({ status: "queued", title: "Söng & more.mp3" });
    expect(received.equals(data)).toBe(true);
  });

  it("passes on the server's message and refuses strange ids", async () => {
    await expect(client.load("song-2")).rejects.toThrow("Unknown song.");
    await expect(client.load("../secret")).rejects.toThrow("Unknown song");
  });
});
