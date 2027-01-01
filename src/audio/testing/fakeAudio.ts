/** Test only: just enough of Web Audio for the audio tests (vitest runs in Node, which has none). Sounds end when a test says so. */
export class FakeParam {
  value: number;
  /** Every scheduled change, as [method, ...arguments]. */
  calls: unknown[][] = [];
  constructor(value: number) { this.value = value; }
  setTargetAtTime(v: number, ...rest: number[]) { this.calls.push(["setTargetAtTime", v, ...rest]); this.value = v; }
  setValueAtTime(v: number, ...rest: number[]) { this.calls.push(["setValueAtTime", v, ...rest]); this.value = v; }
  linearRampToValueAtTime(v: number, ...rest: number[]) { this.calls.push(["linearRampToValueAtTime", v, ...rest]); this.value = v; }
  cancelScheduledValues(...rest: number[]) { this.calls.push(["cancelScheduledValues", ...rest]); }
}

export class FakeNode {
  kind: string;
  to: FakeNode[] = [];
  gain = new FakeParam(1);
  frequency = new FakeParam(350);
  detune = new FakeParam(0);
  Q = new FakeParam(1);
  playbackRate = new FakeParam(1);
  type = "";
  loop = false;
  buffer: { file: number[] } | null = null;
  started = false;
  stoppedAt: number | null = null;
  onended: (() => void) | null = null;
  constructor(kind: string) { this.kind = kind; }
  connect(n: FakeNode) { this.to.push(n); return n; }
  disconnect() { this.to = []; }
  start() { this.started = true; }
  stop(at = 0) { this.stoppedAt = at; }
}

export class FakeContext extends EventTarget {
  state = "suspended";
  currentTime = 0;
  sampleRate = 48000;
  destination = new FakeNode("destination");
  nodes: FakeNode[] = [];
  /** False: resume() stays waiting, as without a click. */
  allowed = true;
  decoded = 0;
  private make(kind: string) { const n = new FakeNode(kind); this.nodes.push(n); return n; }
  createGain() { return this.make("gain"); }
  createBiquadFilter() { return this.make("filter"); }
  createBufferSource() { return this.make("source"); }
  /** The bytes are the buffer; a first byte of 0 is a damaged file. */
  async decodeAudioData(data: ArrayBuffer) {
    this.decoded++;
    const file = [...new Uint8Array(data)];
    if (!file[0]) throw new Error("not audio");
    return { file, duration: 1 };
  }
  private become(state: string) { this.state = state; this.dispatchEvent(new Event("statechange")); }
  resume() { return this.allowed ? Promise.resolve().then(() => this.become("running")) : new Promise<void>(() => {}); }
  suspend() { return Promise.resolve().then(() => this.become("suspended")); }
  close() { this.state = "closed"; return Promise.resolve(); }
  /** The sources that were started, in order. */
  get sources() { return this.nodes.filter((n) => n.kind === "source" && n.started); }
}

export const asContext = (c: FakeContext) => c as unknown as AudioContext;
/** Let promises run. */
export const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
