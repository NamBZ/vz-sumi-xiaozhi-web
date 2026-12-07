import { UPLINK_FRAME_SAMPLES, UPLINK_SAMPLE_RATE } from "./xiaozhi-types";

export interface RecorderCallbacks {
  onPcmFrame: (pcm16Buffer: ArrayBuffer, level: number, rms: number) => void;
  onError?: (message: string) => void;
}

const WORKLET_PROCESSOR_CODE = `
class XiaozhiPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetRate = (options.processorOptions && options.processorOptions.targetRate) || 16000;
    this.frameSamples = (options.processorOptions && options.processorOptions.frameSamples) || 960;
    this.ratio = sampleRate / this.targetRate;
    this.srcIndex = 0;
    this.outBuffer = new Int16Array(this.frameSamples);
    this.outOffset = 0;
    this.sumSquares = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }
    const channel = input[0];
    const len = channel.length;

    while (this.srcIndex < len) {
      const i0 = Math.floor(this.srcIndex);
      const frac = this.srcIndex - i0;
      const s0 = channel[i0];
      const s1 = i0 + 1 < len ? channel[i0 + 1] : s0;
      let sample = s0 + (s1 - s0) * frac;
      if (sample > 1) sample = 1;
      else if (sample < -1) sample = -1;

      this.sumSquares += sample * sample;
      this.outBuffer[this.outOffset++] = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);

      if (this.outOffset >= this.frameSamples) {
        const rms = Math.sqrt(this.sumSquares / this.frameSamples);
        const level = Math.min(1, rms * 4.5);
        const transfer = this.outBuffer.buffer;
        this.port.postMessage({ pcm: transfer, level, rms }, [transfer]);
        this.outBuffer = new Int16Array(this.frameSamples);
        this.outOffset = 0;
        this.sumSquares = 0;
      }

      this.srcIndex += this.ratio;
    }
    this.srcIndex -= len;
    return true;
  }
}
registerProcessor("xiaozhi-pcm-capture", XiaozhiPcmCaptureProcessor);
`;

/**
 * Captures microphone audio, downsamples to 16kHz mono Int16 PCM,
 * and emits exact 60ms (960-sample, 1920-byte) frames for XiaoZhi Opus encoding.
 */
export class MicrophonePcmRecorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private active = false;

  isRecording(): boolean {
    return this.active;
  }

  async start(callbacks: RecorderCallbacks): Promise<void> {
    if (this.active) return;

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      throw new Error(
        "Trình duyệt không hỗ trợ truy cập micro (cần chạy trên localhost hoặc HTTPS)."
      );
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    const source = ctx.createMediaStreamSource(stream);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    silentGain.connect(ctx.destination);

    this.stream = stream;
    this.ctx = ctx;
    this.source = source;
    this.silentGain = silentGain;
    this.active = true;

    if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
      const blob = new Blob([WORKLET_PROCESSOR_CODE], {
        type: "application/javascript",
      });
      const blobUrl = URL.createObjectURL(blob);
      try {
        await ctx.audioWorklet.addModule(blobUrl);
      } finally {
        URL.revokeObjectURL(blobUrl);
      }

      if (!this.active) {
        this.stop();
        return;
      }

      const workletNode = new AudioWorkletNode(ctx, "xiaozhi-pcm-capture", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        processorOptions: {
          targetRate: UPLINK_SAMPLE_RATE,
          frameSamples: UPLINK_FRAME_SAMPLES,
        },
      });

      workletNode.port.onmessage = (
        event: MessageEvent<{ pcm: ArrayBuffer; level: number; rms: number }>
      ) => {
        if (!this.active) return;
        callbacks.onPcmFrame(event.data.pcm, event.data.level, event.data.rms);
      };

      source.connect(workletNode);
      workletNode.connect(silentGain);
      this.workletNode = workletNode;
      return;
    }

    // Fallback for browsers without AudioWorklet
    const ratio = ctx.sampleRate / UPLINK_SAMPLE_RATE;
    let srcIndex = 0;
    let outBuffer = new Int16Array(UPLINK_FRAME_SAMPLES);
    let outOffset = 0;
    let sumSquares = 0;

    const scriptNode = ctx.createScriptProcessor(4096, 1, 1);
    scriptNode.onaudioprocess = (e) => {
      if (!this.active) return;
      const input = e.inputBuffer.getChannelData(0);
      const len = input.length;
      while (srcIndex < len) {
        const i0 = Math.floor(srcIndex);
        const frac = srcIndex - i0;
        const s0 = input[i0];
        const s1 = i0 + 1 < len ? input[i0 + 1] : s0;
        const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
        sumSquares += sample * sample;
        outBuffer[outOffset++] =
          sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);

        if (outOffset >= UPLINK_FRAME_SAMPLES) {
          const rms = Math.sqrt(sumSquares / UPLINK_FRAME_SAMPLES);
          const level = Math.min(1, rms * 4.5);
          callbacks.onPcmFrame(outBuffer.buffer, level, rms);
          outBuffer = new Int16Array(UPLINK_FRAME_SAMPLES);
          outOffset = 0;
          sumSquares = 0;
        }
        srcIndex += ratio;
      }
      srcIndex -= len;
    };

    source.connect(scriptNode);
    scriptNode.connect(silentGain);
    this.scriptNode = scriptNode;
  }

  stop(): void {
    this.active = false;
    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.scriptNode) {
      this.scriptNode.onaudioprocess = null;
      this.scriptNode.disconnect();
      this.scriptNode = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    if (this.silentGain) {
      this.silentGain.disconnect();
      this.silentGain = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
