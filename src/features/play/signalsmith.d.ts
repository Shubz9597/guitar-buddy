declare module "signalsmith-stretch" {
  export interface StretchSchedule {
    /** AudioContext time of the change, in seconds. */
    output?: number;
    active?: boolean;
    /** Position in the loaded audio, in seconds. */
    input?: number;
    rate?: number;
    loopStart?: number;
    loopEnd?: number;
  }
  export interface StretchNode extends AudioWorkletNode {
    schedule(change: StretchSchedule): Promise<unknown>;
    addBuffers(channels: Float32Array[]): Promise<number>;
    dropBuffers(): Promise<unknown>;
  }
  const createStretch: {
    (context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<StretchNode>;
    moduleUrl?: string;
  };
  export default createStretch;
}

declare module "signalsmith-stretch?url" {
  const url: string;
  export default url;
}
