import {
  DEFAULT_AUDIO_DURATION,
  EFFECTIVE_MAX,
  EFFECTIVE_MIN,
  MASTER_MIX_GAIN,
  MEMBER_IDS,
  MEMBERS,
  SIGNALSMITH_VENDOR_URL,
  type MemberId,
} from '../core/constants';
import { clamp } from '../core/pitchMath';

interface StretchScheduleOptions {
  output?: number;
  outputTime?: number;
  active?: boolean;
  input?: number;
  rate?: number;
  semitones?: number;
  tonalityHz?: number;
  formantSemitones?: number;
  formantCompensation?: boolean;
  formantBaseHz?: number;
}

interface StretchNode extends AudioWorkletNode {
  inputTime: number;
  configure(config: {
    preset?: 'default' | 'cheaper';
    blockMs?: number | null;
    intervalMs?: number;
    splitComputation?: boolean;
  }): Promise<void>;
  latency(): Promise<number>;
  schedule(options: StretchScheduleOptions): Promise<unknown>;
}

type SignalsmithStretchFactory = ((
  audioContext: AudioContext,
  options?: AudioWorkletNodeOptions,
) => Promise<StretchNode>) & {
  moduleUrl?: string;
};

export type StretchQualityProfile = 'balanced' | 'ultra-light';

const QUALITY_CONFIGS: Record<
  StretchQualityProfile,
  { blockMs: number; intervalMs: number; splitComputation: boolean }
> = {
  // 必须显式传入 blockMs 才会进入 SignalsmithStretch.mjs 启用 splitComputation 的分支
  balanced: { blockMs: 80, intervalMs: 32, splitComputation: true },
  'ultra-light': { blockMs: 60, intervalMs: 24, splitComputation: true },
};

function isIosWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/** 0.1 秒纯数字零采样 WAV，用于在 iOS Safari/Chrome(WKWebView) 中锁定 Playback 会话并绕开静音拨片 */
const SILENT_KEEPALIVE_WAV =
  'data:audio/wav;base64,UklGRmQGAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YUAGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function setIosPlaybackAudioSession(): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  if (nav.audioSession && nav.audioSession.type !== 'playback') {
    try {
      nav.audioSession.type = 'playback';
    } catch {
      // ignore unsupported or restricted browsers
    }
  }
}

export type EngineLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface EngineLoadProgress {
  completedTracks: number;
  totalTracks: number;
  fraction: number;
  currentTrackLabel: string;
}

interface TrackEntry {
  id: MemberId;
  stemLabel: string;
  isVocal: boolean;
  buffer: AudioBuffer;
  stretchNode: StretchNode;
  dryDelay: DelayNode;
  dryGain: GainNode;
  wetGain: GainNode;
  gain: GainNode;
  activeSource: AudioBufferSourceNode | null;
  duration: number;
  mode: 'dry' | 'warming' | 'wet';
  bypassTimer: number | null;
  warmupTimer: number | null;
}

export interface AudioMetrics {
  rms: number;
  peak: number;
  peakFrequencyHz: number;
  spectralCentroidHz: number;
  contextState: AudioContextState;
  sampleRate: number;
  outputLatencySec: number;
  workletLatencySec: number;
  qualityProfile: StretchQualityProfile;
  activeStretchCount: number;
}

/**
 * 动态加载未混淆的官方 SignalsmithStretch.mjs（避免打包器重命名破坏 Blob Worklet 序列化）
 */
async function loadSignalsmithFactory(): Promise<SignalsmithStretchFactory> {
  const mod = (await import(/* @vite-ignore */ SIGNALSMITH_VENDOR_URL)) as {
    default: SignalsmithStretchFactory;
  };
  if (typeof mod?.default !== 'function') {
    throw new Error('音频变调处理器加载失败：SignalsmithStretch 导出异常');
  }
  // 使用真实同源 HTTPS 模块 URL 注册 AudioWorklet，避免 iOS Chrome(WKWebView) 对 blob: URL 的限制
  mod.default.moduleUrl = SIGNALSMITH_VENDOR_URL;
  return mod.default;
}

/**
 * 五轨独立实时定速变调引擎
 * 架构：5 × AudioBufferSourceNode(playbackRate=1)
 *           ├─> DelayNode(同算法延迟) -> dryGain ─┐
 *           └─> SignalsmithStretch(split=true) -> wetGain ─┴─> GainNode
 *       -> masterMixGain(0.68) -> DynamicsCompressorNode(防削波限幅) -> fadeGain -> analyser -> destination
 *
 * - 严格使用 P6-P10 五条独立音轨，绝不使用合奏混音代替
 * - 绝不修改 playbackRate，五轨共享同一 AudioContext 原生采样时钟原子起播与跳转
 * - 零半音音轨走同延迟纯直通旁路（零相位差），非零轨才激活 STFT；显式传 blockMs 真正启用 splitComputation
 * - P6 人声采用夸张变声：formantCompensation=false, formantSemitones=0（共振峰随音高变化）
 * - getHeardAudioTime() 补偿 AudioWorklet 算法延迟与设备输出延迟，避免音画偏差
 */
export class FiveTrackEngine {
  private ctx: AudioContext | null = null;
  private tracks = new Map<MemberId, TrackEntry>();
  private masterMixGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private fadeGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private fftData: Float32Array<ArrayBuffer> | null = null;
  private timeData: Float32Array<ArrayBuffer> | null = null;
  private keepAliveAudio: HTMLAudioElement | null = null;
  private audioUnlockedBufferPlayed = false;

  private loadStatus: EngineLoadStatus = 'idle';
  private loadPromise: Promise<void> | null = null;
  private errorMessage: string | null = null;

  private duration = DEFAULT_AUDIO_DURATION;
  private isPlayingState = false;
  private anchorAudioTime = 0;
  private anchorCtxTime = 0;
  private pausedAt = 0;
  private workletLatencySec = 0;
  private qualityProfile: StretchQualityProfile = 'balanced';

  private currentSemitones: Record<MemberId, number> = {
    tomori: 0,
    soyo: 0,
    taki: 0,
    mutsumi: 0,
    sakiko: 0,
  };

  private lastScheduleSendMs = 0;
  private pendingScheduleTimer: number | null = null;
  private onEndedCallback: (() => void) | null = null;
  private endedFired = false;

  setOnEnded(cb: (() => void) | null): void {
    this.onEndedCallback = cb;
  }

  getLoadStatus(): EngineLoadStatus {
    return this.loadStatus;
  }

  getErrorMessage(): string | null {
    return this.errorMessage;
  }

  getDuration(): number {
    return this.duration;
  }

  isPlaying(): boolean {
    return this.isPlayingState;
  }

  getContextState(): AudioContextState | 'closed-uninitialized' {
    return this.ctx ? this.ctx.state : 'closed-uninitialized';
  }

  getQualityProfile(): StretchQualityProfile {
    return this.qualityProfile;
  }

  getActiveStretchCount(): number {
    let count = 0;
    for (const entry of this.tracks.values()) {
      if (entry.mode !== 'dry') count += 1;
    }
    return count;
  }

  async downgradeQualityProfile(): Promise<boolean> {
    if (this.qualityProfile === 'ultra-light' || this.loadStatus !== 'ready' || !this.ctx) {
      return false;
    }
    const resumeAt = this.isPlayingState ? this.getHeardAudioTime() : this.pausedAt;
    this.qualityProfile = 'ultra-light';
    const cfg = QUALITY_CONFIGS[this.qualityProfile];
    const entries = Array.from(this.tracks.values());
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      await entry.stretchNode.configure(cfg);
      if (i === 0) {
        this.workletLatencySec = await entry.stretchNode.latency();
      }
    }
    const now = this.ctx.currentTime;
    for (const entry of entries) {
      entry.dryDelay.delayTime.setValueAtTime(this.workletLatencySec, now);
    }
    if (this.isPlayingState) {
      this.startAllSources(resumeAt);
    }
    return true;
  }

  /**
   * 仅支持显式测试参数 ?simulateFail=p6 验证加载失败与重试链路
   */
  private shouldSimulateFail(memberId: MemberId): boolean {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    const flag = params.get('simulateFail');
    if (!flag) return false;
    const key = `haruhikage_sim_fail_used_${flag}`;
    if (window.sessionStorage.getItem(key) === '1') return false;
    if (
      flag === 'all' ||
      (flag === 'p6' && memberId === 'tomori') ||
      flag === memberId
    ) {
      window.sessionStorage.setItem(key, '1');
      return true;
    }
    return false;
  }

  private ensureKeepAliveAudio(): HTMLAudioElement | null {
    // 仅在 iOS / iPadOS WebKit 启用 8kHz 静音保活流，桌面端不挂额外混音流
    if (!isIosWebKit() || typeof Audio === 'undefined') return null;
    if (!this.keepAliveAudio) {
      const el = new Audio(SILENT_KEEPALIVE_WAV);
      el.loop = true;
      el.preload = 'auto';
      el.volume = 1;
      // 绝不设 muted：需要非静音纯零音频流让 iOS 切换 AVAudioSession 至 Playback（绕开静音拨片与防止 <video> 抢占）
      el.muted = false;
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');
      this.keepAliveAudio = el;
    }
    return this.keepAliveAudio;
  }

  private startKeepAlive(): void {
    if (!isIosWebKit()) return;
    const el = this.ensureKeepAliveAudio();
    if (!el || !el.paused) return;
    void el.play().catch(() => {
      // ignore if outside gesture
    });
  }

  private stopKeepAlive(): void {
    if (!isIosWebKit() || !this.keepAliveAudio || this.keepAliveAudio.paused) return;
    try {
      this.keepAliveAudio.pause();
    } catch {
      // ignore
    }
  }

  private ensureContext(): AudioContext {
    setIosPlaybackAudioSession();
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      // 使用设备原生采样率 + playback 缓冲，避免 44.1kHz/96kHz 声卡冲突与 10ms 周期欠载
      try {
        this.ctx = new AudioCtx({ latencyHint: 'playback' });
      } catch {
        this.ctx = new AudioCtx();
      }

      this.ctx.addEventListener('statechange', () => {
        if (!this.ctx) return;
        const st = this.ctx.state as string;
        if (this.isPlayingState && st !== 'running' && st !== 'closed') {
          setIosPlaybackAudioSession();
          void this.ctx.resume().catch(() => {
            // ignore
          });
        }
      });

      this.masterMixGain = this.ctx.createGain();
      this.masterMixGain.gain.value = MASTER_MIX_GAIN;

      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -2;
      this.limiter.knee.value = 6;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.08;

      this.fadeGain = this.ctx.createGain();
      this.fadeGain.gain.value = 1;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      this.analyser.smoothingTimeConstant = 0.25;
      this.fftData = new Float32Array(new ArrayBuffer(this.analyser.frequencyBinCount * 4));
      this.timeData = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));

      this.masterMixGain.connect(this.limiter);
      this.limiter.connect(this.fadeGain);
      this.fadeGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /**
   * 必须在用户点击的同步调用栈内、任何 await 与 <video>.play() 之前执行：
   * 1) 声明 playback audioSession
   * 2) 创建并唤醒 AudioContext（播放 1 采样点纯零 buffer）
   * 3) 启动全零 WAV <audio> 保活，防止 iOS 静音拨片和 <video> 打断 Web Audio
   */
  unlockSync(): void {
    setIosPlaybackAudioSession();
    const ctx = this.ensureContext();
    if (!this.audioUnlockedBufferPlayed) {
      try {
        const silentBuf = ctx.createBuffer(1, 1, ctx.sampleRate);
        const src = ctx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(ctx.destination);
        src.start(0);
        this.audioUnlockedBufferPlayed = true;
      } catch {
        // ignore
      }
    }
    const st = ctx.state as string;
    if (st !== 'running' && st !== 'closed') {
      void ctx.resume().catch(() => {
        // ignore
      });
    }
    this.startKeepAlive();
  }

  /**
   * 在 <video>.play() 后或交互中确保 AudioContext 未处于 suspended / iOS interrupted
   */
  ensureRunning(): void {
    if (!this.ctx) return;
    setIosPlaybackAudioSession();
    const st = this.ctx.state as string;
    if (st !== 'running' && st !== 'closed') {
      void this.ctx.resume().catch(() => {
        // ignore
      });
    }
    if (this.isPlayingState) {
      this.startKeepAlive();
    }
  }

  async unlock(): Promise<void> {
    setIosPlaybackAudioSession();
    const ctx = this.ensureContext();
    const st = ctx.state as string;
    if (st !== 'running' && st !== 'closed') {
      await ctx.resume();
    }
    this.startKeepAlive();
  }

  async load(onProgress?: (progress: EngineLoadProgress) => void): Promise<void> {
    if (this.loadStatus === 'ready') return;
    if (this.loadPromise) return this.loadPromise;

    this.loadStatus = 'loading';
    this.errorMessage = null;

    this.loadPromise = (async () => {
      try {
        const ctx = this.ensureContext();
        const createStretch = await loadSignalsmithFactory();

        await this.clearTracks();

        const total = MEMBERS.length;
        let maxDuration = 0;

        // 并发预拉取五条音轨网络数据，随后按顺序解码（加快加载且不增加解码峰值内存）
        const simFailMap = new Map<MemberId, boolean>();
        const fetchPromises = new Map<MemberId, Promise<ArrayBuffer>>();
        for (const member of MEMBERS) {
          const fail = this.shouldSimulateFail(member.id);
          simFailMap.set(member.id, fail);
          if (!fail) {
            const p = fetch(member.audioUrl, { cache: 'default' }).then((resp) => {
              if (!resp.ok) {
                throw new Error(`无法加载 ${member.stemLabel}（HTTP ${resp.status}）`);
              }
              return resp.arrayBuffer();
            });
            // 吸收并行预取中的错误，避免其余轨未 await 时出现 unhandled rejection
            p.catch(() => {});
            fetchPromises.set(member.id, p);
          }
        }

        const qualityCfg = QUALITY_CONFIGS[this.qualityProfile];

        for (let i = 0; i < total; i++) {
          const member = MEMBERS[i];
          onProgress?.({
            completedTracks: i,
            totalTracks: total,
            fraction: i / total,
            currentTrackLabel: `正在加载 ${member.name}（${member.stemLabel}）`,
          });

          if (simFailMap.get(member.id)) {
            throw new Error(`模拟网络故障：未能加载 ${member.stemLabel}`);
          }

          const arrayBuf = await fetchPromises.get(member.id)!;
          const audioBuf = await ctx.decodeAudioData(arrayBuf);

          // 实时输入模式：AudioBufferSourceNode 同时喂入同延迟 dryDelay 与 SignalsmithStretch
          const stretchNode = await createStretch(ctx, {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
          });

          // 显式传 blockMs 才能真正启用 splitComputation，彻底消除单量子 FFT 撞峰超时
          await stretchNode.configure(qualityCfg);

          if (i === 0) {
            this.workletLatencySec = await stretchNode.latency();
          }

          const dryDelay = ctx.createDelay(0.5);
          dryDelay.delayTime.value = this.workletLatencySec;

          const dryGain = ctx.createGain();
          dryGain.gain.value = 1.0;

          const wetGain = ctx.createGain();
          wetGain.gain.value = 0.0;

          const gain = ctx.createGain();
          gain.gain.value = 1.0;

          dryDelay.connect(dryGain);
          dryGain.connect(gain);
          stretchNode.connect(wetGain);
          wetGain.connect(gain);
          gain.connect(this.masterMixGain!);

          const trackDuration = audioBuf.duration;
          if (trackDuration > maxDuration) maxDuration = trackDuration;

          this.tracks.set(member.id, {
            id: member.id,
            stemLabel: member.stemLabel,
            isVocal: member.isVocal,
            buffer: audioBuf,
            stretchNode,
            dryDelay,
            dryGain,
            wetGain,
            gain,
            activeSource: null,
            duration: trackDuration,
            mode: 'dry',
            bypassTimer: null,
            warmupTimer: null,
          });

          onProgress?.({
            completedTracks: i + 1,
            totalTracks: total,
            fraction: (i + 1) / total,
            currentTrackLabel: `已就绪 ${member.name}（${member.stemLabel}）`,
          });
        }

        if (maxDuration > 0) {
          this.duration = maxDuration;
        }
        this.loadStatus = 'ready';
      } catch (err) {
        await this.clearTracks();
        this.loadStatus = 'error';
        this.errorMessage = err instanceof Error ? err.message : '音频加载失败，请重试';
        throw err;
      } finally {
        this.loadPromise = null;
      }
    })();

    return this.loadPromise;
  }

  private stopActiveSources(stopAtCtxTime?: number): void {
    for (const entry of this.tracks.values()) {
      const src = entry.activeSource;
      if (!src) continue;
      entry.activeSource = null;
      try {
        if (typeof stopAtCtxTime === 'number') {
          src.stop(stopAtCtxTime);
        } else {
          src.stop();
        }
      } catch {
        // already stopped
      }
      // 延迟断开防止正在淡出的尾样本被硬切爆音
      window.setTimeout(() => {
        try {
          src.disconnect();
        } catch {
          // ignore
        }
      }, 80);
    }
  }

  private clearTrackTimers(entry: TrackEntry): void {
    if (entry.bypassTimer !== null) {
      window.clearTimeout(entry.bypassTimer);
      entry.bypassTimer = null;
    }
    if (entry.warmupTimer !== null) {
      window.clearTimeout(entry.warmupTimer);
      entry.warmupTimer = null;
    }
  }

  private async clearTracks(): Promise<void> {
    this.stopActiveSources();
    for (const entry of this.tracks.values()) {
      this.clearTrackTimers(entry);
      try {
        entry.dryDelay.disconnect();
        entry.dryGain.disconnect();
        entry.wetGain.disconnect();
        entry.stretchNode.disconnect();
        entry.gain.disconnect();
      } catch {
        // ignore disconnect error
      }
    }
    this.tracks.clear();
  }

  private getOutputLatencySec(): number {
    if (!this.ctx) return 0;
    const base = Number.isFinite(this.ctx.baseLatency) ? this.ctx.baseLatency : 0;
    const out = Number.isFinite(
      (this.ctx as AudioContext & { outputLatency?: number }).outputLatency,
    )
      ? (this.ctx as AudioContext & { outputLatency: number }).outputLatency
      : 0;
    return clamp(base + out, 0, 0.25);
  }

  /**
   * 原子启动五条独立音轨从 posSec 同步播放（绝不改变 playbackRate）
   */
  private startAllSources(posSec: number): void {
    const ctx = this.ctx;
    if (!ctx || this.tracks.size !== MEMBER_IDS.length) return;

    const clampedPos = clamp(posSec, 0, this.duration);
    const hasActiveSource = Array.from(this.tracks.values()).some((e) => e.activeSource !== null);
    const now = ctx.currentTime;
    const stopOldAt = now + 0.015;
    const startAt = hasActiveSource ? now + 0.032 : now + 0.025;

    if (this.fadeGain) {
      const g = this.fadeGain.gain;
      g.cancelScheduledValues(now);
      if (hasActiveSource) {
        g.setValueAtTime(Math.max(0.0001, g.value), now);
        g.linearRampToValueAtTime(0.0001, stopOldAt);
        g.setValueAtTime(0.0001, Math.max(stopOldAt, startAt - 0.002));
      } else {
        g.setValueAtTime(0.0001, now);
      }
      g.linearRampToValueAtTime(1.0, startAt + 0.02);
    }

    if (hasActiveSource) {
      this.stopActiveSources(stopOldAt);
    }

    const switchAt = hasActiveSource ? Math.max(stopOldAt, startAt - 0.002) : now;

    for (const id of MEMBER_IDS) {
      const entry = this.tracks.get(id);
      if (!entry) continue;
      this.clearTrackTimers(entry);

      const src = ctx.createBufferSource();
      src.buffer = entry.buffer;
      src.playbackRate.value = 1;
      // 同时连接直通延迟与 stretchNode：SignalsmithStretch 在 !active 时仍会读取 inputs[c % inputs.length]
      src.connect(entry.dryDelay);
      src.connect(entry.stretchNode);

      if (clampedPos < entry.duration) {
        src.start(startAt, clampedPos);
      }
      entry.activeSource = src;

      const semitones = clamp(this.currentSemitones[id], EFFECTIVE_MIN, EFFECTIVE_MAX);
      const isZero = Math.abs(semitones) <= 1e-4;

      entry.dryGain.gain.cancelScheduledValues(now);
      entry.wetGain.gain.cancelScheduledValues(now);
      if (hasActiveSource) {
        entry.dryGain.gain.setValueAtTime(entry.dryGain.gain.value, now);
        entry.wetGain.gain.setValueAtTime(entry.wetGain.gain.value, now);
      }
      entry.dryGain.gain.setValueAtTime(isZero ? 1 : 0, switchAt);
      entry.wetGain.gain.setValueAtTime(isZero ? 0 : 1, switchAt);
      entry.mode = isZero ? 'dry' : 'wet';

      void entry.stretchNode.schedule({
        output: startAt,
        outputTime: startAt,
        active: !isZero,
        semitones: isZero ? 0 : semitones,
        // P6 人声采用夸张变声（共振峰随音高同向移动）
        formantCompensation: false,
        formantSemitones: 0,
        formantBaseHz: 0,
        tonalityHz: 8000,
      });
    }

    this.anchorAudioTime = clampedPos;
    this.anchorCtxTime = startAt;
    this.pausedAt = clampedPos;
    this.isPlayingState = true;
    this.endedFired = false;
    this.startKeepAlive();
  }

  async play(fromAudioTime?: number): Promise<void> {
    await this.unlock();
    if (this.loadStatus !== 'ready') {
      await this.load();
    }
    const startPos =
      typeof fromAudioTime === 'number'
        ? fromAudioTime
        : this.pausedAt >= this.duration - 0.05
          ? 0
          : this.pausedAt;

    this.startAllSources(startPos);
  }

  pause(): void {
    const ctx = this.ctx;
    if (!this.isPlayingState) return;

    const currentPos = this.getHeardAudioTime();
    this.pausedAt = currentPos;
    this.isPlayingState = false;

    if (this.pendingScheduleTimer !== null) {
      window.clearTimeout(this.pendingScheduleTimer);
      this.pendingScheduleTimer = null;
    }

    if (ctx) {
      const now = ctx.currentTime;
      const stopAt = now + 0.02;
      if (this.fadeGain) {
        const g = this.fadeGain.gain;
        g.cancelScheduledValues(now);
        g.setValueAtTime(Math.max(0.0001, g.value), now);
        g.linearRampToValueAtTime(0.0001, stopAt);
      }
      this.stopActiveSources(stopAt + 0.005);
      for (const id of MEMBER_IDS) {
        const entry = this.tracks.get(id);
        if (!entry) continue;
        this.clearTrackTimers(entry);
        entry.mode = 'dry';
        void entry.stretchNode.schedule({
          output: stopAt + 0.005,
          outputTime: stopAt + 0.005,
          active: false,
        });
      }
    } else {
      this.stopActiveSources();
    }
    this.stopKeepAlive();
  }

  seek(targetAudioTime: number): void {
    const clamped = clamp(targetAudioTime, 0, this.duration);
    this.endedFired = false;

    if (!this.isPlayingState) {
      this.pausedAt = clamped;
      this.anchorAudioTime = clamped;
      return;
    }

    this.startAllSources(clamped);
  }

  setEffectiveSemitones(map: Record<MemberId, number>): void {
    let changed = false;
    for (const id of MEMBER_IDS) {
      const next = clamp(map[id], EFFECTIVE_MIN, EFFECTIVE_MAX);
      if (Math.abs(next - this.currentSemitones[id]) > 1e-4) {
        this.currentSemitones[id] = next;
        changed = true;
      }
    }
    if (!changed || !this.isPlayingState || !this.ctx) return;

    const nowMs = performance.now();
    const minIntervalMs = 16;
    const elapsed = nowMs - this.lastScheduleSendMs;

    if (elapsed >= minIntervalMs) {
      this.flushSemitones();
    } else if (this.pendingScheduleTimer === null) {
      this.pendingScheduleTimer = window.setTimeout(() => {
        this.pendingScheduleTimer = null;
        this.flushSemitones();
      }, minIntervalMs - elapsed);
    }
  }

  private flushSemitones(): void {
    const ctx = this.ctx;
    if (!ctx || !this.isPlayingState) return;
    this.lastScheduleSendMs = performance.now();

    const now = ctx.currentTime;
    const applyAt = now + 0.012;
    for (const id of MEMBER_IDS) {
      const entry = this.tracks.get(id);
      if (!entry) continue;
      const semi = this.currentSemitones[id];

      if (Math.abs(semi) > 1e-4) {
        // 目标非零：取消滞回旁路计时
        if (entry.bypassTimer !== null) {
          window.clearTimeout(entry.bypassTimer);
          entry.bypassTimer = null;
        }

        if (entry.mode === 'dry') {
          // 立即预热 STFT 管道，先保持直通等 workletLatencySec 流出有效音频后再 20ms 交叉淡化，避免静音断层
          void entry.stretchNode.schedule({
            output: now,
            outputTime: now,
            active: true,
            semitones: semi,
            formantCompensation: false,
            formantSemitones: 0,
            formantBaseHz: 0,
            tonalityHz: 8000,
          });
          const fadeStart = now + this.workletLatencySec;
          const fadeEnd = fadeStart + 0.02;
          entry.dryGain.gain.cancelScheduledValues(now);
          entry.wetGain.gain.cancelScheduledValues(now);
          entry.dryGain.gain.setValueAtTime(1, now);
          entry.wetGain.gain.setValueAtTime(0, now);
          entry.dryGain.gain.setValueAtTime(1, fadeStart);
          entry.wetGain.gain.setValueAtTime(0, fadeStart);
          entry.dryGain.gain.linearRampToValueAtTime(0, fadeEnd);
          entry.wetGain.gain.linearRampToValueAtTime(1, fadeEnd);
          entry.mode = 'warming';
          entry.warmupTimer = window.setTimeout(() => {
            entry.warmupTimer = null;
            if (entry.mode === 'warming') {
              entry.mode = 'wet';
            }
          }, (this.workletLatencySec + 0.025) * 1000);
        } else {
          // 已在 warming 或 wet：持续更新半音
          void entry.stretchNode.schedule({
            output: applyAt,
            outputTime: applyAt,
            active: true,
            semitones: semi,
            formantCompensation: false,
            formantSemitones: 0,
            formantBaseHz: 0,
            tonalityHz: 8000,
          });
        }
      } else {
        // 目标为零：若已在 dry 则不发冗余 IPC；否则先归零音高，450ms 后无变动再切回直通并停用 STFT
        if (entry.mode === 'dry') {
          continue;
        }
        void entry.stretchNode.schedule({
          output: applyAt,
          outputTime: applyAt,
          active: true,
          semitones: 0,
          formantCompensation: false,
          formantSemitones: 0,
          formantBaseHz: 0,
          tonalityHz: 8000,
        });
        if (entry.bypassTimer === null) {
          entry.bypassTimer = window.setTimeout(() => {
            entry.bypassTimer = null;
            if (!this.isPlayingState || !this.ctx || Math.abs(this.currentSemitones[id]) > 1e-4) {
              return;
            }
            if (entry.warmupTimer !== null) {
              window.clearTimeout(entry.warmupTimer);
              entry.warmupTimer = null;
            }
            const t = this.ctx.currentTime;
            entry.dryGain.gain.cancelScheduledValues(t);
            entry.wetGain.gain.cancelScheduledValues(t);
            entry.dryGain.gain.setValueAtTime(entry.dryGain.gain.value, t);
            entry.wetGain.gain.setValueAtTime(entry.wetGain.gain.value, t);
            entry.dryGain.gain.linearRampToValueAtTime(1, t + 0.025);
            entry.wetGain.gain.linearRampToValueAtTime(0, t + 0.025);
            entry.mode = 'dry';
            void entry.stretchNode.schedule({
              output: t + 0.035,
              outputTime: t + 0.035,
              active: false,
              semitones: 0,
              formantCompensation: false,
              formantSemitones: 0,
              formantBaseHz: 0,
              tonalityHz: 8000,
            });
          }, 450);
        }
      }
    }
  }

  /**
   * 返回观众实际听到的歌曲时间（补偿 AudioWorklet 处理延迟 + 设备输出延迟）
   * 抵达 duration 时干净停止并触发 onEnded（不做循环）
   */
  getHeardAudioTime(): number {
    if (!this.isPlayingState || !this.ctx) {
      return clamp(this.pausedAt, 0, this.duration);
    }
    const pipelineLatency = this.getOutputLatencySec() + this.workletLatencySec;
    const raw = this.anchorAudioTime + (this.ctx.currentTime - this.anchorCtxTime) - pipelineLatency;
    const clamped = clamp(raw, 0, this.duration);

    if (raw >= this.duration && !this.endedFired) {
      this.endedFired = true;
      this.isPlayingState = false;
      this.pausedAt = this.duration;
      const stopAt = this.ctx.currentTime + 0.015;
      this.stopActiveSources(stopAt);
      for (const id of MEMBER_IDS) {
        const entry = this.tracks.get(id);
        if (!entry) continue;
        this.clearTrackTimers(entry);
        entry.mode = 'dry';
        void entry.stretchNode.schedule({
          output: stopAt,
          outputTime: stopAt,
          active: false,
        });
      }
      this.stopKeepAlive();
      this.onEndedCallback?.();
    }

    return clamped;
  }

  getAudioMetrics(): AudioMetrics {
    if (!this.ctx || !this.analyser || !this.fftData || !this.timeData) {
      return {
        rms: 0,
        peak: 0,
        peakFrequencyHz: 0,
        spectralCentroidHz: 0,
        contextState: this.ctx ? this.ctx.state : 'suspended',
        sampleRate: 48000,
        outputLatencySec: 0,
        workletLatencySec: this.workletLatencySec,
        qualityProfile: this.qualityProfile,
        activeStretchCount: this.getActiveStretchCount(),
      };
    }

    this.analyser.getFloatTimeDomainData(this.timeData);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const v = this.timeData[i];
      sumSq += v * v;
      const abs = Math.abs(v);
      if (abs > peak) peak = abs;
    }
    const rms = Math.sqrt(sumSq / this.timeData.length);

    this.analyser.getFloatFrequencyData(this.fftData);
    const binWidth = this.ctx.sampleRate / this.analyser.fftSize;
    let maxDb = -Infinity;
    let maxBin = 0;
    let weightedSum = 0;
    let magSum = 0;
    const startBin = Math.max(1, Math.floor(60 / binWidth));
    const endBin = Math.min(this.fftData.length - 1, Math.ceil(10000 / binWidth));
    for (let i = startBin; i <= endBin; i++) {
      const db = this.fftData[i];
      if (db > maxDb) {
        maxDb = db;
        maxBin = i;
      }
      const mag = Math.pow(10, Math.max(-100, db) / 20);
      weightedSum += i * binWidth * mag;
      magSum += mag;
    }

    return {
      rms,
      peak,
      peakFrequencyHz: maxDb > -90 ? maxBin * binWidth : 0,
      spectralCentroidHz: magSum > 1e-8 ? weightedSum / magSum : 0,
      contextState: this.ctx.state,
      sampleRate: this.ctx.sampleRate,
      outputLatencySec: this.getOutputLatencySec(),
      workletLatencySec: this.workletLatencySec,
      qualityProfile: this.qualityProfile,
      activeStretchCount: this.getActiveStretchCount(),
    };
  }

  setDebugTrackGains(gains: Partial<Record<MemberId, number>>): void {
    for (const id of MEMBER_IDS) {
      const entry = this.tracks.get(id);
      if (!entry) continue;
      if (typeof gains[id] === 'number') {
        entry.gain.gain.value = gains[id]!;
      }
    }
  }

  async dispose(): Promise<void> {
    if (this.pendingScheduleTimer !== null) {
      window.clearTimeout(this.pendingScheduleTimer);
      this.pendingScheduleTimer = null;
    }
    this.isPlayingState = false;
    this.stopKeepAlive();
    if (this.keepAliveAudio) {
      this.keepAliveAudio.src = '';
      this.keepAliveAudio = null;
    }
    await this.clearTracks();
    if (this.ctx) {
      try {
        await this.ctx.close();
      } catch {
        // ignore close error
      }
      this.ctx = null;
    }
    this.masterMixGain = null;
    this.limiter = null;
    this.fadeGain = null;
    this.analyser = null;
  }
}
