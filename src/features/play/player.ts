import createStretch, { type StretchNode } from "signalsmith-stretch";
import stretchUrl from "signalsmith-stretch?url";
import { audioEngine } from "../../audio/engine";
import { synthClick, TICKER_SOURCE } from "../../audio/metronome";
import { clickGrid, clicksBetween, clockAt, countIn, peaks, positionAt, startPosition, type Beat, type Loop, type Segment } from "./transport";

// The package's own file doubles as its worklet module. Loading that file
// (instead of the source text the library would generate from itself) keeps it
// working after minification.
createStretch.moduleUrl = stretchUrl;

export type CountInMode = "off" | "start" | "loop";

export interface PlayerSettings {
  rate: number;
  loop: Loop | null;
  countIn: CountInMode;
  /** 0.5, 1 or 2: corrects a detected tempo that is half or double. */
  beatFactor: number;
  /** 0..1, how much of the original guitar to keep. */
  guitar: number;
  /** 0..1 */
  volume: number;
  /** 0..1, clicks on every beat of the song. */
  metronome: number;
  beats: readonly Beat[];
}

export type PlayerPhase = "stopped" | "counting" | "playing";

export const PEAKS_PER_SECOND = 100;
/** Time to get a change to the audio thread, incl. the stretcher's latency. */
const LEAD_S = 0.15;
const FADE_S = 0.008;
/** How far ahead metronome clicks are lined up; more than a late timer tick. */
const CLICK_AHEAD_S = 0.3;

/**
 * Plays a song's backing and guitar as one 4-channel stream, so they can never
 * drift apart. At full speed the untouched audio plays; below it, Signalsmith
 * Stretch slows it down without changing the pitch.
 */
export class SongPlayer {
  onPhase: ((phase: PlayerPhase) => void) | null = null;
  readonly duration: number;
  readonly backingPeaks: Float32Array;
  readonly guitarPeaks: Float32Array;

  private readonly context: AudioContext;
  private readonly audio: AudioBuffer;
  private readonly tempo: number | null;
  private readonly clicks: Record<1 | 2, AudioBuffer>;

  private readonly input: GainNode;
  private readonly guitarGains: GainNode[];
  private readonly master: GainNode;
  private readonly clickGain: GainNode;
  private readonly metronomeGain: GainNode;
  private readonly nodes: AudioNode[];

  private stretch: StretchNode | null = null;
  private stretchReady: Promise<void> | null = null;
  private readonly stretchGain: GainNode;
  private stretchActive = false;
  private source: { node: AudioBufferSourceNode; gain: GainNode } | null = null;
  private clickSources: { node: AudioBufferSourceNode; time: number }[] = [];
  private grid: Beat[] = [];
  private get times() {
    return this.settings.beats.map((beat) => beat.t);
  }
  /** Metronome clicks are lined up until this clock time. */
  private clickedUntil = 0;

  private settings: PlayerSettings;
  private segment: Segment | null = null;
  private position = 0;
  private phase: PlayerPhase = "stopped";
  private ticker: Worker | null = null;
  private stopAt: number | null = null;
  /** Changes on every start, stop and seek, so a slow start knows it was overtaken. */
  private run = 0;
  private disposed = false;

  private constructor(
    context: AudioContext,
    backing: AudioBuffer,
    guitar: AudioBuffer,
    tempo: number | null,
    settings: PlayerSettings,
  ) {
    this.context = context;
    this.tempo = tempo;
    this.settings = settings;
    this.grid = clickGrid(settings.beats, settings.beatFactor);
    const length = Math.min(backing.length, guitar.length);
    const rate = backing.sampleRate;
    this.audio = context.createBuffer(4, length, rate);
    const channels = [backing, guitar].map((buffer) => {
      const left = buffer.getChannelData(0).subarray(0, length);
      return [left, buffer.numberOfChannels > 1 ? buffer.getChannelData(1).subarray(0, length) : left];
    });
    channels.flat().forEach((data, channel) => this.audio.copyToChannel(data, channel));
    this.duration = length / rate;
    this.backingPeaks = peaks(channels[0], rate, PEAKS_PER_SECOND);
    this.guitarPeaks = peaks(channels[1], rate, PEAKS_PER_SECOND);

    // input (4 channels) -> backing L/R straight, guitar L/R through the slider -> stereo
    this.input = context.createGain();
    this.input.channelCount = 4;
    this.input.channelCountMode = "explicit";
    this.input.channelInterpretation = "discrete";
    const splitter = context.createChannelSplitter(4);
    const merger = context.createChannelMerger(2);
    this.guitarGains = [context.createGain(), context.createGain()];
    this.master = context.createGain();
    this.clickGain = context.createGain();
    this.clickGain.gain.value = 0.6;
    this.metronomeGain = context.createGain();
    this.input.connect(splitter);
    for (const side of [0, 1]) {
      splitter.connect(merger, side, side);
      splitter.connect(this.guitarGains[side], side + 2);
      this.guitarGains[side].connect(merger, 0, side);
    }
    merger.connect(this.master);
    this.master.connect(context.destination);
    this.clickGain.connect(context.destination);
    this.metronomeGain.connect(context.destination);
    this.stretchGain = this.makeSourceGain();
    this.stretchGain.gain.value = 0;
    this.nodes = [this.input, splitter, merger, ...this.guitarGains, this.master, this.clickGain, this.metronomeGain, this.stretchGain];
    this.clicks = { 1: synthClick(context, 1250), 2: synthClick(context, 1850) };
    this.applyLevels(0);
  }

  static async create(
    files: { backing: Uint8Array<ArrayBuffer>; guitar: Uint8Array<ArrayBuffer> },
    tempo: number | null,
    settings: PlayerSettings,
  ): Promise<SongPlayer> {
    const context = await audioEngine.getContext();
    const decode = (bytes: Uint8Array<ArrayBuffer>) => context.decodeAudioData(bytes.slice().buffer);
    const backing = await decode(files.backing);
    const guitar = await decode(files.guitar);
    return new SongPlayer(context, backing, guitar, tempo, settings);
  }

  private makeSourceGain() {
    const gain = this.context.createGain();
    gain.channelCount = 4;
    gain.channelCountMode = "explicit";
    gain.channelInterpretation = "discrete";
    gain.connect(this.input);
    return gain;
  }

  // ---------- Controls ----------

  /** Song time that is audible right now. */
  get currentPosition(): number {
    if (!this.segment) return this.position;
    return Math.min(this.duration, positionAt(this.segment, this.context.currentTime - audioEngine.outputLatency));
  }

  get isActive() {
    return this.phase !== "stopped";
  }

  async play() {
    const run = ++this.run;
    await audioEngine.getContext(); // resumes a suspended context
    if (this.settings.rate < 1) await this.loadStretch();
    if (run !== this.run || this.disposed) return;
    this.begin();
  }

  pause() {
    this.position = this.currentPosition;
    this.halt();
    this.setPhase("stopped");
  }

  /** While playing, the music carries straight on from the new place; the count-in is for starting. */
  seek(position: number) {
    const target = Math.min(this.duration, Math.max(0, position));
    if (this.isActive) void this.change(target);
    else this.position = target;
  }

  update(settings: PlayerSettings) {
    const previous = this.settings;
    this.settings = settings;
    this.applyLevels(0.02);
    if (settings.beats !== previous.beats || settings.beatFactor !== previous.beatFactor) {
      this.grid = clickGrid(settings.beats, settings.beatFactor);
      if (this.phase === "playing") this.cancelClicks(this.context.currentTime);
    }
    if (!this.isActive) return;
    const loopChanged = settings.loop?.start !== previous.loop?.start || settings.loop?.end !== previous.loop?.end;
    if (settings.rate === previous.rate && !loopChanged && settings.countIn === previous.countIn) return;
    if (this.phase === "counting") void this.play();
    else void this.change(null);
  }

  dispose() {
    this.disposed = true;
    this.halt();
    this.onPhase = null;
    // Let the fade-out finish before cutting the wires.
    setTimeout(() => {
      this.nodes.forEach((node) => node.disconnect());
      this.stretch?.disconnect();
      void this.stretch?.dropBuffers();
      this.stretch = null;
    }, 60);
  }

  // ---------- Playback ----------

  /** Applies new settings, or jumps to `target`, without a gap: the old audio plays until the new audio starts. */
  private async change(target: number | null) {
    const run = ++this.run;
    if (this.settings.rate < 1) await this.loadStretch();
    if (run !== this.run || this.disposed || !this.segment) return;
    const output = this.context.currentTime + LEAD_S;
    this.start(target ?? positionAt(this.segment, output), output, output, []);
  }

  /** Starts from `position`, after a count-in when asked for one. */
  private begin() {
    const { rate, loop, countIn: mode, beatFactor } = this.settings;
    const now = this.context.currentTime;
    const input = startPosition(this.position, loop, this.duration);
    const clicks = mode === "off" ? [] : countIn(input, rate, this.times, this.tempo, beatFactor);
    this.start(input, now + LEAD_S - (clicks[0] ?? 0), now, clicks);
  }

  /** Plays from song time `from` at clock time `output`; whatever is sounding fades out at `until`. */
  private start(from: number, output: number, until: number, clicks: number[]) {
    const { rate, loop, countIn: mode } = this.settings;
    const input = startPosition(from, loop, this.duration);
    const stretched = rate < 1 && this.stretch !== null;
    // The stretcher can jump to a new place or speed by itself.
    const carryOn = stretched && this.stretchActive && until === output;
    this.cancelClicks(until);
    this.fadeDirect(until);
    if (!carryOn) this.fadeStretch(until);

    this.position = input;
    // A count-in before every pass needs a stop at the loop end; otherwise the loop runs seamlessly.
    const seamless = loop && mode !== "loop" ? loop : null;
    this.segment = { output, input, rate, loop: seamless };
    this.stopAt = seamless ? null : clockAt(this.segment, loop ? loop.end : this.duration);
    if (stretched) this.startStretch(this.segment, carryOn);
    else this.startDirect(this.segment);

    clicks.forEach((offset, i) => this.click(output + offset, i === 0, this.clickGain));
    this.clickedUntil = output - 0.001;
    this.setPhase(clicks.length > 0 ? "counting" : "playing");
    this.startTicker();
  }

  private startDirect({ output, input, loop }: Segment) {
    const node = this.context.createBufferSource();
    const gain = this.makeSourceGain();
    node.buffer = this.audio;
    if (loop) {
      node.loop = true;
      node.loopStart = loop.start;
      node.loopEnd = loop.end;
    }
    node.connect(gain);
    // Fade in just before the start, so a hit right on it keeps its attack.
    const early = Math.min(FADE_S, input);
    gain.gain.setValueAtTime(early > 0 ? 0 : 1, output - early);
    if (early > 0) gain.gain.linearRampToValueAtTime(1, output);
    node.start(output - early, input - early);
    if (this.stopAt !== null) node.stop(this.stopAt);
    this.source = { node, gain };
  }

  private startStretch({ output, input, rate, loop }: Segment, carryOn: boolean) {
    this.stretchActive = true;
    // Run in a little early (silent, unless carrying on) so the first hit is complete.
    const early = carryOn ? 0 : FADE_S * 4;
    void this.stretch!.schedule({
      output: output - early,
      input: input - early * rate,
      rate,
      active: true,
      loopStart: loop?.start ?? 0,
      loopEnd: loop?.end ?? 0,
    });
    const { gain } = this.stretchGain;
    if (carryOn) {
      gain.cancelScheduledValues(this.context.currentTime);
      gain.setValueAtTime(1, this.context.currentTime);
    } else {
      gain.setValueAtTime(0, output - FADE_S);
      gain.linearRampToValueAtTime(1, output);
    }
    if (this.stopAt !== null) {
      gain.setValueAtTime(1, Math.max(this.stopAt, output));
      gain.linearRampToValueAtTime(0, this.stopAt + FADE_S * 2);
    }
  }

  private fadeDirect(at: number) {
    if (!this.source) return;
    const { node, gain } = this.source;
    this.source = null;
    gain.gain.cancelScheduledValues(at);
    gain.gain.setTargetAtTime(0, at, FADE_S / 3);
    node.onended = () => gain.disconnect();
    node.stop(at + FADE_S * 3);
  }

  private fadeStretch(at: number) {
    if (!this.stretchActive) return;
    this.stretchActive = false;
    const { gain } = this.stretchGain;
    gain.cancelScheduledValues(at);
    gain.setTargetAtTime(0, at, FADE_S / 3);
    void this.stretch?.schedule({ output: at + FADE_S * 3, active: false });
  }

  /** Takes back every click from clock time `from` on. */
  private cancelClicks(from: number) {
    for (const { node, time } of this.clickSources) if (time >= from) node.stop();
    this.clickSources = this.clickSources.filter(({ time }) => time < from && time > this.context.currentTime - 1);
    this.clickedUntil = Math.min(this.clickedUntil, from);
  }

  private lineUpMetronome(now: number) {
    if (!this.segment) return;
    const from = Math.max(this.clickedUntil, now);
    const to = Math.min(now + CLICK_AHEAD_S, this.stopAt ?? Infinity);
    if (to <= from) return;
    this.clickedUntil = to;
    // Lined up even when silent, so turning the metronome up works at once.
    for (const { t, first } of clicksBetween(this.segment, this.grid, from, to)) this.click(t, first, this.metronomeGain);
  }

  private halt() {
    this.run += 1;
    const now = this.context.currentTime;
    this.cancelClicks(0);
    this.fadeDirect(now);
    this.fadeStretch(now);
    this.segment = null;
    this.stopAt = null;
    this.ticker?.terminate();
    this.ticker = null;
  }

  private click(time: number, accent: boolean, output: GainNode) {
    const node = this.context.createBufferSource();
    node.buffer = this.clicks[accent ? 2 : 1];
    node.connect(output);
    node.start(time);
    this.clickSources.push({ node, time });
    if (this.clickSources.length > 64) this.clickSources.splice(0, 32);
  }

  // A worker's timer keeps going when the window is hidden behind OBS or a DAW.
  private startTicker() {
    if (this.ticker) return;
    const url = URL.createObjectURL(new Blob([TICKER_SOURCE], { type: "text/javascript" }));
    this.ticker = new Worker(url);
    URL.revokeObjectURL(url);
    this.ticker.onmessage = () => this.tick();
    this.ticker.postMessage(25);
  }

  private tick() {
    if (!this.segment) return;
    const now = this.context.currentTime;
    if (this.phase === "counting" && now >= this.segment.output) this.setPhase("playing");
    this.lineUpMetronome(now);
    if (this.stopAt === null) return;
    const { loop, rate, beatFactor } = this.settings;
    if (loop) {
      // Line up the next pass a little ahead, so its count-in starts exactly where this pass ends.
      if (now < this.stopAt - LEAD_S) return;
      const end = Math.max(this.stopAt, now);
      const clicks = countIn(loop.start, rate, this.times, this.tempo, beatFactor);
      this.start(loop.start, end - (clicks[0] ?? 0), end, clicks);
    } else if (now >= this.stopAt + FADE_S) {
      this.position = 0;
      this.halt();
      this.setPhase("stopped");
    }
  }

  private setPhase(phase: PlayerPhase) {
    if (this.phase === phase) return;
    this.phase = phase;
    this.onPhase?.(phase);
  }

  private applyLevels(smooth: number) {
    const set = (param: AudioParam, value: number) =>
      smooth > 0 ? param.setTargetAtTime(value, this.context.currentTime, smooth) : param.setValueAtTime(value, 0);
    this.guitarGains.forEach(({ gain }) => set(gain, this.settings.guitar ** 2));
    set(this.master.gain, this.settings.volume ** 2);
    set(this.metronomeGain.gain, this.settings.metronome ** 2);
  }

  /** The stretcher needs its own copy of the song, so it only loads when the song is slowed down. */
  private loadStretch(): Promise<void> {
    this.stretchReady ??= (async () => {
      const node = await createStretch(this.context, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [4],
        channelInterpretation: "discrete",
      });
      const channels = [0, 1, 2, 3].map((channel) => this.audio.getChannelData(channel));
      await node.addBuffers(channels);
      if (this.disposed) {
        void node.dropBuffers();
        return;
      }
      node.connect(this.stretchGain);
      this.stretch = node;
    })().catch((error) => {
      this.stretchReady = null;
      throw error;
    });
    return this.stretchReady;
  }
}
