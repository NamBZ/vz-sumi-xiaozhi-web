export interface VoiceActivityGateConfig {
  /** Number of initial 60ms frames to drop after mic open (2 frames = 120ms). */
  startupDiscardFrames?: number;
  /** Number of 60ms frames buffered before speech onset (5 frames = 300ms). */
  preRollFrames?: number;
  /** Consecutive speech frames required to open the gate (2 frames = 120ms). */
  onsetFrames?: number;
  /** Trailing silence frames before signaling end-of-utterance fallback (40 frames = 2.4s). */
  silenceStopFrames?: number;
  /** Minimum absolute RMS floor to count as speech (~-36 dBFS). */
  minSpeechRms?: number;
  /** Multiplier above adaptive ambient noise floor to open the gate. */
  speechMultiplier?: number;
  /** Multiplier above adaptive noise floor to remain in speech state (hysteresis). */
  sustainMultiplier?: number;
}

export interface GateOutput {
  /** Whether this frame is part of an active speech segment. */
  speaking: boolean;
  /** True on the exact transition from waiting -> speaking (gate just opened). */
  speechStarted: boolean;
  /** True if sustained trailing silence after speech exceeded silenceStopFrames. */
  silenceTimeout: boolean;
  /** Ordered PCM frames to transmit upstream (includes pre-roll flush on speechStarted). */
  framesToSend: ArrayBuffer[];
  /** Current adaptive noise floor RMS (for diagnostics/tests). */
  noiseFloorRms: number;
  /** Current speech onset RMS threshold. */
  thresholdRms: number;
}

/**
 * Local adaptive Voice Activity Gate (Noise Gate + 300ms pre-roll + 120ms startup pop suppression).
 * Prevents sending startup clicks and ambient silence to upstream ASR, eliminating
 * Whisper/FunASR silence hallucinations while preserving the first syllable via pre-roll.
 */
export class VoiceActivityGate {
  private readonly startupDiscardFrames: number;
  private readonly preRollFrames: number;
  private readonly onsetFrames: number;
  private readonly silenceStopFrames: number;
  private readonly minSpeechRms: number;
  private readonly speechMultiplier: number;
  private readonly sustainMultiplier: number;

  private seenFrames = 0;
  private noiseFloorRms = 0.006;
  private calibrationCount = 0;
  private consecutiveSpeech = 0;
  private consecutiveSilence = 0;
  private isSpeaking = false;
  private preRoll: ArrayBuffer[] = [];

  constructor(config: VoiceActivityGateConfig = {}) {
    this.startupDiscardFrames = config.startupDiscardFrames ?? 2; // 120ms @ 60ms/frame
    this.preRollFrames = config.preRollFrames ?? 5; // 300ms @ 60ms/frame
    this.onsetFrames = config.onsetFrames ?? 2; // 120ms debounce against clicks
    this.silenceStopFrames = config.silenceStopFrames ?? 40; // 2.4s trailing silence fallback
    this.minSpeechRms = config.minSpeechRms ?? 0.016;
    this.speechMultiplier = config.speechMultiplier ?? 2.6;
    this.sustainMultiplier = config.sustainMultiplier ?? 1.6;
  }

  reset(): void {
    this.seenFrames = 0;
    this.noiseFloorRms = 0.006;
    this.calibrationCount = 0;
    this.consecutiveSpeech = 0;
    this.consecutiveSilence = 0;
    this.isSpeaking = false;
    this.preRoll = [];
  }

  get speaking(): boolean {
    return this.isSpeaking;
  }

  processFrame(pcm: ArrayBuffer, rms: number): GateOutput {
    this.seenFrames += 1;

    const onsetThreshold = Math.max(
      this.minSpeechRms,
      this.noiseFloorRms * this.speechMultiplier
    );

    // 1. Drop first 120ms after mic opens to suppress hardware DC-offset pop/click.
    if (this.seenFrames <= this.startupDiscardFrames) {
      return {
        speaking: false,
        speechStarted: false,
        silenceTimeout: false,
        framesToSend: [],
        noiseFloorRms: this.noiseFloorRms,
        thresholdRms: onsetThreshold,
      };
    }

    // 2. Waiting state: adapt noise floor on quiet frames & maintain 300ms pre-roll ring.
    if (!this.isSpeaking) {
      this.preRoll.push(pcm);
      const maxBuffered = this.preRollFrames + this.onsetFrames;
      if (this.preRoll.length > maxBuffered) {
        this.preRoll.shift();
      }

      if (rms >= onsetThreshold) {
        this.consecutiveSpeech += 1;
        if (this.consecutiveSpeech >= this.onsetFrames) {
          this.isSpeaking = true;
          this.consecutiveSilence = 0;
          const flushed = this.preRoll;
          this.preRoll = [];
          return {
            speaking: true,
            speechStarted: true,
            silenceTimeout: false,
            framesToSend: flushed,
            noiseFloorRms: this.noiseFloorRms,
            thresholdRms: onsetThreshold,
          };
        }
      } else {
        this.consecutiveSpeech = 0;
        // Adapt ambient noise floor cleanly (faster during initial 3 quiet frames).
        const alpha = this.calibrationCount < 3 ? 0.35 : 0.06;
        this.calibrationCount += 1;
        const clampedRms = Math.max(0.001, Math.min(0.04, rms));
        this.noiseFloorRms =
          this.noiseFloorRms * (1 - alpha) + clampedRms * alpha;
      }

      return {
        speaking: false,
        speechStarted: false,
        silenceTimeout: false,
        framesToSend: [],
        noiseFloorRms: this.noiseFloorRms,
        thresholdRms: Math.max(
          this.minSpeechRms,
          this.noiseFloorRms * this.speechMultiplier
        ),
      };
    }

    // 3. Speaking state: stream frames live & track trailing silence (with hysteresis).
    const sustainThreshold = Math.max(
      this.minSpeechRms * 0.65,
      this.noiseFloorRms * this.sustainMultiplier
    );

    if (rms >= sustainThreshold) {
      this.consecutiveSilence = 0;
    } else {
      this.consecutiveSilence += 1;
    }

    const silenceTimeout = this.consecutiveSilence >= this.silenceStopFrames;
    if (silenceTimeout) {
      this.isSpeaking = false;
      this.consecutiveSpeech = 0;
      this.consecutiveSilence = 0;
    }

    return {
      speaking: this.isSpeaking,
      speechStarted: false,
      silenceTimeout,
      framesToSend: [pcm],
      noiseFloorRms: this.noiseFloorRms,
      thresholdRms: sustainThreshold,
    };
  }
}
