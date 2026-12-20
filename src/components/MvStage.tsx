import { useEffect, useImperativeHandle, useRef, forwardRef, type ReactNode } from 'react';
import { DEFAULT_MV_DURATION, MV_POSTER_URL, MV_URL } from '../core/constants';
import { audioToMvTime } from '../core/pitchMath';

export interface MvStageHandle {
  /** 必须在用户点击同步上下文内调用，打破 iOS WebKit 忽略 preload 与异步拦截 play() 的限制 */
  unlockFromGesture(): void;
  /** 根据当前五轨真实听到的音频时间同步 MV 画面 */
  syncToAudioTime(audioTime: number, isPlaying: boolean, forceSeek?: boolean): void;
  /** 拖拽进度条期间的节流预览定位（避免高频写 currentTime 淹没 iOS WebKit 解码/网络请求） */
  scrubToAudioTime(audioTime: number, isPlaying: boolean): void;
  /** 松手或点击副歌标记时的精确提交定位 */
  commitSeekToAudioTime(audioTime: number, isPlaying: boolean): void;
  getCurrentMvTime(): number;
  getMvDuration(): number;
  isHoldingLastFrame(): boolean;
  isMuted(): boolean;
  hasVideoFrame(): boolean;
}

interface MvStageProps {
  onDurationReady?: (duration: number) => void;
  onVideoError?: () => void;
  onVideoPlaying?: () => void;
  overlayNotice?: ReactNode;
}

/**
 * MV 舞台组件
 * - 16:9 原画等比居中完整显示，上下中日文歌词 100% 不裁切
 * - 底层低分辨率 canvas 镜像绘制同一视频帧并柔和模糊填充两侧留白
 * - <video> 物理无音轨 + muted + volume=0 多重静音保险
 * - 兼容 iOS Safari / Chrome (WebKit)：点击同步解锁、移除 readyState>=2 播放死锁、seeking 保护与首帧 poster
 * - 尾段视频先结束约 1.50 秒时保留最后可见帧，等待五轨尾音结束
 */
export const MvStage = forwardRef<MvStageHandle, MvStageProps>(
  ({ onDurationReady, onVideoError, onVideoPlaying, overlayNotice }, ref) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const mvDurationRef = useRef<number>(DEFAULT_MV_DURATION);
    const holdLastFrameRef = useRef<boolean>(false);
    const lastSeekAtRef = useRef<number>(0);
    const lastScrubSeekAtRef = useRef<number>(0);
    const latestScrubTargetRef = useRef<number | null>(null);
    const lastScrubRequestedTargetRef = useRef<number | null>(null);
    const seekStartedAtRef = useRef<number>(0);
    const lastBackdropDrawMsRef = useRef<number>(0);

    const wantsPlayingRef = useRef<boolean>(false);
    const playPendingRef = useRef<boolean>(false);
    const pendingSeekRef = useRef<number | null>(null);

    const ensureMutedInline = (video: HTMLVideoElement) => {
      if (!video.muted || video.volume !== 0 || !video.defaultMuted) {
        video.muted = true;
        video.defaultMuted = true;
        video.volume = 0;
      }
      if (!video.playsInline) {
        video.playsInline = true;
      }
    };

    const drawBlurredBackdrop = (force = false) => {
      const video = videoRef.current;
      const canvas = bgCanvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;
      const nowMs = performance.now();
      // 常规播放降频至 ~13fps，减少弱机 CPU/GPU 抢占
      if (!force && nowMs - lastBackdropDrawMsRef.current < 75) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        lastBackdropDrawMsRef.current = nowMs;
      } catch {
        // ignore transient frame read error
      }
    };

    const requestPlay = (video: HTMLVideoElement, pauseIfCancelled: boolean) => {
      if (playPendingRef.current || !video.paused) return;
      ensureMutedInline(video);
      playPendingRef.current = true;
      let promise: Promise<void> | undefined;
      try {
        promise = video.play();
      } catch {
        playPendingRef.current = false;
        return;
      }
      if (promise && typeof promise.then === 'function') {
        promise
          .then(() => {
            if (pauseIfCancelled && !wantsPlayingRef.current && !video.paused) {
              video.pause();
            } else {
              onVideoPlaying?.();
            }
          })
          .catch(() => {
            // 等待下次交互或 canplay 再次尝试
          })
          .finally(() => {
            playPendingRef.current = false;
          });
      } else {
        playPendingRef.current = false;
        if (!pauseIfCancelled || wantsPlayingRef.current) {
          onVideoPlaying?.();
        }
      }
    };

    const performPreviewSeek = (video: HTMLVideoElement, target: number, nowMs: number) => {
      try {
        const fastVideo = video as HTMLVideoElement & { fastSeek?: (t: number) => void };
        if (typeof fastVideo.fastSeek === 'function') {
          fastVideo.fastSeek(target);
        } else {
          video.currentTime = target;
        }
        lastScrubSeekAtRef.current = nowMs;
        lastScrubRequestedTargetRef.current = target;
        seekStartedAtRef.current = nowMs;
      } catch {
        pendingSeekRef.current = target;
      }
    };

    const applyPendingSeek = (video: HTMLVideoElement) => {
      if (pendingSeekRef.current === null || video.readyState < 1) return;
      const target = pendingSeekRef.current;
      pendingSeekRef.current = null;
      if (Math.abs(video.currentTime - target) > 0.04) {
        try {
          const nowMs = performance.now();
          video.currentTime = target;
          lastSeekAtRef.current = nowMs;
          seekStartedAtRef.current = nowMs;
        } catch {
          // ignore if media not yet seekable
        }
      }
    };

    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;

      ensureMutedInline(video);
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.setAttribute('x5-playsinline', 'true');

      const handleLoadedMetadata = () => {
        if (Number.isFinite(video.duration) && video.duration > 10) {
          mvDurationRef.current = video.duration;
          onDurationReady?.(video.duration);
        }
        // 如果尚未收到更精确的待定位点，则默认定位到音频 00:00 对应的 MV 初始帧 (+0.9849s)
        if (pendingSeekRef.current === null) {
          pendingSeekRef.current = audioToMvTime(0, mvDurationRef.current).time;
        }
        applyPendingSeek(video);
        if (wantsPlayingRef.current && !holdLastFrameRef.current && video.paused) {
          requestPlay(video, false);
        }
      };

      const handleCanPlay = () => {
        applyPendingSeek(video);
        if (wantsPlayingRef.current && !holdLastFrameRef.current && video.paused) {
          requestPlay(video, false);
        }
        drawBlurredBackdrop(true);
      };

      const handleLoadedData = () => {
        drawBlurredBackdrop(true);
      };

      const handleSeeked = () => {
        seekStartedAtRef.current = 0;
        drawBlurredBackdrop(true);
        const scrubTarget = latestScrubTargetRef.current;
        if (scrubTarget !== null) {
          const prevRequested = lastScrubRequestedTargetRef.current;
          const userMovedFurther = prevRequested === null || Math.abs(scrubTarget - prevRequested) > 0.2;
          if (userMovedFurther && Math.abs(video.currentTime - scrubTarget) > 0.2) {
            performPreviewSeek(video, scrubTarget, performance.now());
            return;
          }
        } else if (wantsPlayingRef.current && !holdLastFrameRef.current && video.paused) {
          requestPlay(video, false);
        }
      };

      const handlePlaying = () => {
        onVideoPlaying?.();
        drawBlurredBackdrop(true);
      };

      video.addEventListener('loadedmetadata', handleLoadedMetadata);
      video.addEventListener('canplay', handleCanPlay);
      video.addEventListener('loadeddata', handleLoadedData);
      video.addEventListener('seeked', handleSeeked);
      video.addEventListener('playing', handlePlaying);

      return () => {
        video.removeEventListener('loadedmetadata', handleLoadedMetadata);
        video.removeEventListener('canplay', handleCanPlay);
        video.removeEventListener('loadeddata', handleLoadedData);
        video.removeEventListener('seeked', handleSeeked);
        video.removeEventListener('playing', handlePlaying);
      };
    }, [onDurationReady, onVideoPlaying]);

    const unlockFromGesture = () => {
      const video = videoRef.current;
      if (!video) return;
      ensureMutedInline(video);
      // 打破 iOS WebKit 忽略 preload="auto" 的行为，在点击瞬间立即拉取视频流（避免打断正在加载中的请求）
      if (video.readyState === 0 && video.networkState !== HTMLMediaElement.NETWORK_LOADING) {
        try {
          video.load();
        } catch {
          // ignore
        }
      }
      // 在用户手势同步栈内提前拿到静音 play() 授权；若音频尚未完成解码则随后暂停等待
      if (video.paused && !holdLastFrameRef.current) {
        requestPlay(video, true);
      }
    };

    useImperativeHandle(ref, () => ({
      unlockFromGesture,

      scrubToAudioTime(audioTime: number, isPlaying: boolean) {
        const video = videoRef.current;
        if (!video) return;

        ensureMutedInline(video);
        wantsPlayingRef.current = isPlaying;

        const mapped = audioToMvTime(audioTime, mvDurationRef.current);
        holdLastFrameRef.current = mapped.holdLastFrame;
        latestScrubTargetRef.current = mapped.time;

        if (mapped.holdLastFrame && !video.paused) {
          video.pause();
        }

        if (video.readyState < 1) {
          pendingSeekRef.current = mapped.time;
          if (video.networkState !== HTMLMediaElement.NETWORK_LOADING) {
            try {
              video.load();
            } catch {
              // ignore
            }
          }
          return;
        }

        // 寻址尚未完成时仅更新最新目标，等 seeked 事件自动追赶，防止连续取消解码/网络请求
        if (video.seeking) {
          return;
        }

        const nowMs = performance.now();
        if (nowMs - lastScrubSeekAtRef.current >= 140) {
          performPreviewSeek(video, mapped.time, nowMs);
        }
      },

      commitSeekToAudioTime(audioTime: number, isPlaying: boolean) {
        const video = videoRef.current;
        if (!video) return;

        ensureMutedInline(video);
        latestScrubTargetRef.current = null;
        lastScrubRequestedTargetRef.current = null;
        wantsPlayingRef.current = isPlaying;

        const mapped = audioToMvTime(audioTime, mvDurationRef.current);
        holdLastFrameRef.current = mapped.holdLastFrame;
        if (video.playbackRate !== 1) {
          video.playbackRate = 1;
        }

        if (video.readyState < 1) {
          pendingSeekRef.current = mapped.time;
          if (video.networkState !== HTMLMediaElement.NETWORK_LOADING) {
            try {
              video.load();
            } catch {
              // ignore
            }
          }
          if (isPlaying && !mapped.holdLastFrame) {
            requestPlay(video, false);
          } else if (!video.paused) {
            video.pause();
          }
          return;
        }

        pendingSeekRef.current = null;
        const nowMs = performance.now();
        try {
          video.currentTime = mapped.time;
          lastSeekAtRef.current = nowMs;
          seekStartedAtRef.current = nowMs;
        } catch {
          pendingSeekRef.current = mapped.time;
        }

        if (isPlaying && !mapped.holdLastFrame) {
          requestPlay(video, false);
        } else if (!video.paused) {
          video.pause();
        }
        drawBlurredBackdrop(true);
      },

      syncToAudioTime(audioTime: number, isPlaying: boolean, forceSeek = false) {
        const video = videoRef.current;
        if (!video) return;

        ensureMutedInline(video);
        if (forceSeek) {
          latestScrubTargetRef.current = null;
          lastScrubRequestedTargetRef.current = null;
        }
        wantsPlayingRef.current = isPlaying;

        const mapped = audioToMvTime(audioTime, mvDurationRef.current);
        holdLastFrameRef.current = mapped.holdLastFrame;

        if (mapped.holdLastFrame) {
          if (!video.paused) {
            video.pause();
          }
          if (video.readyState >= 1) {
            if (!video.seeking && Math.abs(video.currentTime - mapped.time) > 0.1) {
              const nowMs = performance.now();
              video.currentTime = mapped.time;
              lastSeekAtRef.current = nowMs;
              seekStartedAtRef.current = nowMs;
            }
          } else {
            pendingSeekRef.current = mapped.time;
          }
          drawBlurredBackdrop(true);
          return;
        }

        if (!isPlaying) {
          if (!video.paused) {
            video.pause();
          }
          if (video.playbackRate !== 1) {
            video.playbackRate = 1;
          }
          if (video.readyState >= 1) {
            if ((forceSeek || Math.abs(video.currentTime - mapped.time) > 0.04) && (!video.seeking || forceSeek)) {
              const nowMs = performance.now();
              video.currentTime = mapped.time;
              lastSeekAtRef.current = nowMs;
              seekStartedAtRef.current = nowMs;
            }
          } else {
            pendingSeekRef.current = mapped.time;
          }
          drawBlurredBackdrop(true);
          return;
        }

        // 播放状态：不再要求 readyState >= 2，避免 iOS WebKit 死锁
        if (video.paused) {
          requestPlay(video, false);
        }

        if (video.readyState < 1) {
          pendingSeekRef.current = mapped.time;
          return;
        }

        if (pendingSeekRef.current !== null) {
          applyPendingSeek(video);
        }

        const nowMs = performance.now();
        const seekStalled =
          video.seeking && seekStartedAtRef.current > 0 && nowMs - seekStartedAtRef.current > 1500;

        // 缓冲/寻址期间避免频繁写 currentTime 打断网络分段请求；若 seek 卡死超过 1.5s 则重试恢复
        if (video.seeking && !forceSeek && !seekStalled) {
          return;
        }

        const drift = video.currentTime - mapped.time;
        const absDrift = Math.abs(drift);

        if (
          forceSeek ||
          seekStalled ||
          (video.readyState >= 2 && !video.seeking && absDrift > 0.25 && nowMs - lastSeekAtRef.current > 1200)
        ) {
          video.playbackRate = 1;
          try {
            video.currentTime = mapped.time;
            lastSeekAtRef.current = nowMs;
            seekStartedAtRef.current = nowMs;
          } catch {
            pendingSeekRef.current = mapped.time;
          }
        } else if (absDrift > 0.035) {
          // 两档平滑微调视频速率追齐音频时钟，避免轻度抖动时频繁生拽画面倒退
          const step = absDrift > 0.12 ? 0.08 : 0.04;
          video.playbackRate = drift > 0 ? 1 - step : 1 + step;
        } else if (video.playbackRate !== 1) {
          video.playbackRate = 1;
        }

        drawBlurredBackdrop(false);
      },

      getCurrentMvTime() {
        return videoRef.current?.currentTime ?? 0;
      },

      getMvDuration() {
        return mvDurationRef.current;
      },

      isHoldingLastFrame() {
        return holdLastFrameRef.current;
      },

      isMuted() {
        const v = videoRef.current;
        return !v || v.muted || v.volume === 0;
      },

      hasVideoFrame() {
        const v = videoRef.current;
        return Boolean(v && v.readyState >= 2 && v.videoWidth > 0);
      },
    }));

    return (
      <div
        className="mv-stage"
        aria-label="春日影 MV 画面"
        onClick={() => {
          // 若音频在播放但视频因系统限制被暂停，点一下画面即可手动唤醒
          if (wantsPlayingRef.current) {
            onVideoPlaying?.();
            if (videoRef.current?.paused) {
              unlockFromGesture();
            }
          }
        }}
      >
        <canvas
          ref={bgCanvasRef}
          className="mv-backdrop-canvas"
          width={160}
          height={90}
          aria-hidden="true"
        />
        <div className="mv-backdrop-tint" aria-hidden="true" />
        <video
          ref={videoRef}
          className="mv-video"
          src={MV_URL}
          poster={MV_POSTER_URL}
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          onError={() => onVideoError?.()}
        />
        {overlayNotice}
      </div>
    );
  },
);

MvStage.displayName = 'MvStage';
