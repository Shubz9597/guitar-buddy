import { describe, expect, it } from "vitest";
import { parseProbe } from "./catalog";
import { buildLibrary, libraryPrompt, resolveLibrary, type RawLibraryFile } from "./library";
import { parseRecipe } from "./recipe";
import { buildReaperScript } from "./reaper-script";
import { researchTone, type ZaiPath } from "./research";

const ROOT = String.raw`Z:\Guitar Stuff`;
const JCM = String.raw`Z:\Guitar Stuff\fx Chains\Marshall JCM 800 2203`;
const V30 = String.raw`Z:\Guitar Stuff\fx Chains\Celestion Vintage30 - Cenzo Townshend Mix`;
const jcmMeta = (gain: number, hash: string) => ({
  gear_make: "Marshall JCM 800 2203 2008",
  gear_model: "Marshall JCM 800 2203 2008",
  gear_type: "amp",
  gain,
  weights_hash: hash,
});

// Shaped like the owner's folders: tone3000 captures, one copied twice, a
// template-metadata full rig, an IR pack in several sample rates, and a
// recording that is a .wav but not an IR.
const FILES: RawLibraryFile[] = [
  { path: `${JCM}\\JCM800 2203 - P5 B5 M5 T5 MV6 G8 - AZG - 700.nam`, type: "nam", meta: jcmMeta(0.3846, "h8") },
  { path: `${JCM}\\JCM800 2203 - P5 B5 M5 T5 MV6 G10 - AZG - 700.nam`, type: "nam", meta: jcmMeta(0.44, "h10") },
  { path: String.raw`Z:\Guitar Stuff\Spare copies\JCM800 2203 - P5 B5 M5 T5 MV6 G10 - AZG - 700.nam`, type: "nam", meta: jcmMeta(0.44, "h10") },
  {
    path: String.raw`Z:\Guitar Stuff\NAM Models\Fender DRRI _ Clean _ SM57 + Royer R-121 _ Full Rig.nam`,
    type: "nam",
    meta: { gear_make: "tz-make", gear_model: "tz-model", gear_type: "amp", gain: 0.33 },
  },
  { path: `${V30}\\44.1 kHz\\200 ms\\Cenzo Celestion V30 Mix.wav`, type: "wav", sampleRate: 44100, seconds: 0.2 },
  { path: `${V30}\\48.0 kHz\\200 ms\\Cenzo Celestion V30 Mix.wav`, type: "wav", sampleRate: 48000, seconds: 0.2 },
  { path: `${V30}\\48.0 kHz\\500 ms\\Cenzo Celestion V30 Mix.wav`, type: "wav", sampleRate: 48000, seconds: 0.5 },
  { path: String.raw`Z:\Guitar Stuff\REAPER Projects\Media\take.wav`, type: "wav", sampleRate: 48000, seconds: 96 },
];

const library = buildLibrary({ folders: [ROOT], files: FILES });
const [g8, g10, fender] = library.captures;

describe("buildLibrary", () => {
  it("lists each capture once, with its gear, kind and drive", () => {
    expect(library.captures.map((c) => c.name)).toEqual([
      "JCM800 2203 - P5 B5 M5 T5 MV6 G8 - AZG - 700",
      "JCM800 2203 - P5 B5 M5 T5 MV6 G10 - AZG - 700",
      "Fender DRRI _ Clean _ SM57 + Royer R-121 _ Full Rig",
    ]);
    expect(g8).toMatchObject({ id: "c1", gear: "Marshall JCM 800 2203 2008", kind: "amp", drive: 0.38 });
    // Placeholder metadata is ignored: the folder names the gear, the file name says full rig.
    expect(fender).toMatchObject({ gear: "Unsorted", kind: "full rig" });
  });

  it("keeps one IR per sample-rate variant, preferring 48 kHz, and skips recordings", () => {
    expect(library.irs).toEqual([{ id: "i1", path: `${V30}\\48.0 kHz\\200 ms\\Cenzo Celestion V30 Mix.wav`, name: "Cenzo Celestion V30 Mix", pack: "Celestion Vintage30 - Cenzo Townshend Mix" }]);
  });
});

describe("libraryPrompt", () => {
  it("groups captures by gear with ids and drive, and IRs by pack", () => {
    const text = libraryPrompt(library);
    expect(text).toContain("- Marshall JCM 800 2203 2008 (amp only: needs a cab IR):");
    expect(text).toContain("c2 JCM800 2203 - P5 B5 M5 T5 MV6 G10 - AZG - 700, drive 0.44");
    expect(text).toContain("- Celestion Vintage30 - Cenzo Townshend Mix:\n    i1 Cenzo Celestion V30 Mix");
  });

  it("samples big groups and says how many it left out", () => {
    const many = buildLibrary({
      folders: [ROOT],
      files: Array.from({ length: 30 }, (_, i) => ({ path: `${ROOT}\\Gods_Cab\\48\\SM57\\57_${i}.wav`, type: "wav" as const, sampleRate: 48000, seconds: 0.2 })),
    });
    const text = libraryPrompt(many, { irsPerPack: 5 });
    expect(text.match(/^ {4}i\d+/gm)).toHaveLength(5);
    expect(text).toContain("(25 more in this pack not listed)");
  });

  it("is empty when there is nothing in the library", () => {
    expect(libraryPrompt(buildLibrary({ folders: [], files: [] }))).toBe("");
  });
});

const GATEWAY = "VST3: Gateway (Atkinson Advanced Modeling, LLC)";
const withAmp = (block: Record<string, unknown>, extra: Record<string, unknown>[] = []) =>
  parseRecipe({
    song: "Kill the King",
    artist: "Megadeth",
    sections: [{ name: "Rhythm", chain: [{ kind: "amp", plugin: GATEWAY, params: [], confidence: "likely", ...block }, ...extra] }],
    sources: [],
  });

describe("resolveLibrary", () => {
  it("turns ids, paths and unique file names into paths", () => {
    for (const ref of ["c1", "C1", g8.path, g8.name]) {
      const { recipe, problems } = resolveLibrary(withAmp({ capture: ref, ir: "i1" }), library);
      expect(problems).toEqual([]);
      expect(recipe.sections[0].chain[0]).toMatchObject({ capture: g8.path, ir: library.irs[0].path });
    }
  });

  it("explains unknown ids, a missing capture or cab, and a doubled cab", () => {
    const problems = (block: Record<string, unknown>, extra?: Record<string, unknown>[]) => resolveLibrary(withAmp(block, extra), library).problems;
    expect(problems({ capture: "c99" })).toEqual([expect.stringContaining('capture "c99" is not in the player\'s captures')]);
    expect(problems({})).toEqual([expect.stringContaining('needs "capture"')]);
    expect(problems({ capture: "c2" })).toEqual([expect.stringContaining("c2 is amp only")]);
    expect(problems({ capture: "c2", ir: "i7" })).toEqual([expect.stringContaining('IR "i7" is not in'), expect.stringContaining("c2 is amp only")]);
    expect(problems({ capture: "c3", ir: "i1" })).toEqual([expect.stringContaining("already includes a cab")]);
    // A cab block after the amp is fine instead of an IR.
    expect(problems({ capture: "c2" }, [{ kind: "cab", plugin: "VST: ReaEQ (Cockos)", params: [], confidence: "guess" }])).toEqual([]);
  });

  it("makes an amp sim before Gateway a pedal only, with its amp and cab off", () => {
    const NOLLY = "VST3: Archetype Nolly (Neural DSP)";
    const boosted = (params: { name: string; value: string }[]) =>
      parseRecipe({
        song: "S",
        artist: "A",
        sections: [
          {
            name: "R",
            chain: [
              { kind: "drive", plugin: NOLLY, params: [{ name: "OD1 Active", value: "Active" }, ...params], confidence: "guess" },
              { kind: "amp", plugin: GATEWAY, capture: "c2", ir: "i1", params: [], confidence: "likely" },
              // After Gateway an amp sim may be used for its effects; that is not checked here.
              { kind: "reverb", plugin: NOLLY, params: [], confidence: "guess" },
            ],
          },
        ],
        sources: [],
      });
    expect(resolveLibrary(boosted([]), library).problems).toEqual([expect.stringContaining("switch its amp and cab off")]);
    expect(resolveLibrary(boosted([{ name: "Active Amps", value: "Inactive" }, { name: "Cab 1 Active", value: "Off" }]), library).problems).toEqual([
      expect.stringContaining("switch its cab off"),
    ]);
    expect(resolveLibrary(boosted([{ name: "Active Amps", value: "Inactive" }, { name: "Cab Active", value: "Inactive" }]), library).problems).toEqual([]);
  });

  it("refuses files on plugins that cannot load them", () => {
    const recipe = parseRecipe({
      song: "S",
      artist: "A",
      sections: [{ name: "R", chain: [{ kind: "amp", plugin: "VST3: Archetype Nolly (Neural DSP)", capture: "c1", params: [], confidence: "guess" }] }],
      sources: [],
    });
    expect(resolveLibrary(recipe, library).problems).toEqual([expect.stringContaining("only Gateway or NeuralAmpModeler")]);
  });
});

describe("building a tone with captures", () => {
  it("puts the capture and IR paths in the REAPER script, escaped for Lua", () => {
    const { recipe } = resolveLibrary(withAmp({ capture: "c1", ir: "i1" }), library);
    const lua = buildReaperScript(recipe, { newProject: true });
    expect(lua).toContain(String.raw`capture = "Z:\\Guitar Stuff\\fx Chains\\Marshall JCM 800 2203\\JCM800 2203 - P5 B5 M5 T5 MV6 G8 - AZG - 700.nam"`);
    expect(lua).toContain(String.raw`ir = "Z:\\Guitar Stuff\\fx Chains\\Celestion Vintage30 - Cenzo Townshend Mix\\48.0 kHz\\200 ms\\Cenzo Celestion V30 Mix.wav"`);
    expect(lua).toContain("local err = loadFiles(track, fx, block.capture, block.ir)");
    // Lua escapes survive the JS template: the chunk is split on "\n", not on a raw newline.
    expect(lua).toContain('chunk:find("\\n", start, true)');
    expect(withAmp({}).sections[0].chain[0].capture).toBeUndefined();
    expect(buildReaperScript(withAmp({}), { newProject: true })).toContain("capture = nil, ir = nil");
  });

  it("shows the researcher the captures and resolves its ids to files", async () => {
    const RIG = "https://example.com/rig";
    const facts = Object.fromEntries(["players", "guitars", "amps", "effects", "studio"].map((t) => [t, { finding: "JCM800 2203", sources: [RIG] }]));
    const draft = (block: Record<string, unknown>) =>
      JSON.stringify({
        song: "Kill the King",
        artist: "Megadeth",
        facts,
        sections: [{ name: "Rhythm", chain: [{ kind: "amp", plugin: GATEWAY, params: [{ name: "Input", value: "12.0" }], confidence: "likely", ...block }] }],
        sources: [RIG],
        signature: ["JCM800 crunch"],
        match: { rating: "close", summary: "The real amp." },
      });
    const replies = [
      { choices: [{ message: { role: "assistant", content: "", tool_calls: [{ id: "t", function: { name: "search_web", arguments: '{"query":"rig"}' } }] } }] },
      { choices: [{ message: { role: "assistant", content: draft({ capture: "c2" }) } }] },
      { choices: [{ message: { role: "assistant", content: draft({ capture: "c2", ir: "i1" }) } }] },
    ];
    const bodies: Record<string, unknown>[] = [];
    const post = async (path: ZaiPath, body: unknown) => {
      bodies.push(body as Record<string, unknown>);
      if (path === "/web_search") return { search_result: [{ title: "Rig", link: RIG, content: "JCM800" }] };
      return replies.shift();
    };
    const result = await researchTone("Kill the King Megadeth", parseProbe("[]"), post, { library, installedFx: [GATEWAY] });

    const messages = (i: number) => bodies[i].messages as { role: string; content: string }[];
    expect(messages(0)[0].content).toContain("c2 JCM800 2203 - P5 B5 M5 T5 MV6 G10 - AZG - 700, drive 0.44");
    expect(messages(0)[0].content).toContain('set Gateway "Input" to about +12 dB');
    expect(messages(0)[0].content).toContain("OD1 Level = 0.95");
    // The amp-only capture without a cab is sent back, then the fixed recipe resolves to files.
    expect(messages(3).filter((m) => m.role === "user").at(-1)?.content).toContain("c2 is amp only");
    expect(result.recipe.sections[0].chain[0]).toMatchObject({ capture: g10.path, ir: library.irs[0].path });
  });
});
