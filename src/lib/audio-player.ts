/**
 * Streaming Int16 PCM Web Audio player with jitter-buffered scheduling,
 * live gain/mute control, and instant barge-in abort support.
 */
export class StreamingPcmPlayer {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private sampleRate = 24000;
  private volume = 0.8;
  private muted = false;
  private onPlaybackDrainedCallback: (() => void) | null = null;

  setOnPlaybackDrained(callback: (() => void) | null): void {
    this.onPlaybackDrainedCallback = callback;
  }

  isPlaybackIdle(): boolean {
    return this.activeSources.size === 0;
  }

  setSampleRate(rate: number): void {
    if (rate > 0 && rate !== this.sampleRate) {
      this.sampleRate = rate;
    }
  }

  setVolume(volumePercent: number): void {
    this.volume = Math.max(0, Math.min(1, volumePercent / 100));
    this.applyGain();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyGain();
  }

  async ensureUnlocked(): Promise<void> {
    const ctx = this.getOrCreateContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
  }

  enqueuePcm16(buffer: ArrayBuffer): void {
    if (buffer.byteLength < 2) return;
    const ctx = this.getOrCreateContext();
    if (ctx.state === "suspended") {
      void ctx.resume();
    }

    const int16 = new Int16Array(buffer);
    const sampleCount = int16.length;
    if (sampleCount === 0) return;

    const audioBuffer = ctx.createBuffer(1, sampleCount, this.sampleRate);
    const channelData = audioBuffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      channelData[i] = int16[i] / 32768;
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.gainNode!);

    const now = ctx.currentTime;
    // Leave a tiny 40ms jitter margin when starting from silence to prevent clicks.
    if (this.nextStartTime < now + 0.01) {
      this.nextStartTime = now + 0.04;
    }

    const scheduledAt = this.nextStartTime;
    this.nextStartTime += audioBuffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      source.disconnect();
      if (this.activeSources.size === 0) {
        this.nextStartTime = 0;
        this.onPlaybackDrainedCallback?.();
      }
    };
    source.start(scheduledAt);
  }

  stop(): void {
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.gainNode = null;
    }
  }

  private getOrCreateContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.gainNode.connect(this.ctx.destination);
      this.applyGain();
    }
    return this.ctx;
  }

  private applyGain(): void {
    if (this.gainNode && this.ctx) {
      const target = this.muted ? 0 : this.volume;
      this.gainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
    }
  }
}
