import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import { DEFAULT_MV_DURATION, MV_URL } from '../core/constants';
import { audioToMvTime } from '../core/pitchMath';

export interface MvStageHandle {
  /** 根据当前五轨真实听到的音频时间同步 MV 画面 */
  syncToAudioTime(audioTime: number, isPlaying: boolean, forceSeek?: boolean): void;
  getCurrentMvTime(): number;
  getMvDuration(): number;
  isHoldingLastFrame(): boolean;
  isMuted(): boolean;
  hasVideoFrame(): boolean;
}

interface MvStageProps {
  onDurationReady?: (duration: number) => void;
  onVideoError?: () => void;
}

/**
 * MV 舞台组件
 * - 16:9 原画等比居中完整显示，上下中日文歌词 100% 不裁切
 * - 底层低分辨率 canvas 镜像绘制同一视频帧并柔和模糊填充两侧留白
 * - <video> 物理无音轨 + muted + volume=0 多重静音保险
 * - 尾段视频先结束约 1.50 秒时保留最后可见帧，等待五轨尾音结束
 */
export const MvStage = forwardRef<MvStageHandle, MvStageProps>(
  ({ onDurationReady, onVideoError }, ref) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const mvDurationRef = useRef<number>(DEFAULT_MV_DURATION);
    const holdLastFrameRef = useRef<boolean>(false);
    const lastSeekAtRef = useRef<number>(0);

    // 柔和模糊背景实时绘制当前视频帧
    const drawBlurredBackdrop = () => {
      const video = videoRef.current;
      const canvas = bgCanvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      } catch {
        // ignore transient frame read error
      }
    };

    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;
      video.muted = true;
      video.defaultMuted = true;
      video.volume = 0;

      const handleLoadedMetadata = () => {
        if (Number.isFinite(video.duration) && video.duration > 10) {
          mvDurationRef.current = video.duration;
          onDurationReady?.(video.duration);
        }
        // 首次加载即定位至音频 00:00 对应的 MV 初始帧 (+0.9849s)
        const mapped = audioToMvTime(0, mvDurationRef.current);
        video.currentTime = mapped.time;
      };

      const handleSeeked = () => {
        drawBlurredBackdrop();
      };

      const handleLoadedData = () => {
        drawBlurredBackdrop();
      };

      video.addEventListener('loadedmetadata', handleLoadedMetadata);
      video.addEventListener('loadeddata', handleLoadedData);
      video.addEventListener('seeked', handleSeeked);

      return () => {
        video.removeEventListener('loadedmetadata', handleLoadedMetadata);
        video.removeEventListener('loadeddata', handleLoadedData);
        video.removeEventListener('seeked', handleSeeked);
      };
    }, [onDurationReady]);

    useImperativeHandle(ref, () => ({
      syncToAudioTime(audioTime: number, isPlaying: boolean, forceSeek = false) {
        const video = videoRef.current;
        if (!video) return;

        // 多重静音保护
        if (!video.muted || video.volume !== 0) {
          video.muted = true;
          video.volume = 0;
        }

        const mapped = audioToMvTime(audioTime, mvDurationRef.current);
        holdLastFrameRef.current = mapped.holdLastFrame;

        if (mapped.holdLastFrame) {
          if (!video.paused) {
            video.pause();
          }
          if (video.readyState >= 1 && Math.abs(video.currentTime - mapped.time) > 0.1) {
            video.currentTime = mapped.time;
          }
          drawBlurredBackdrop();
          return;
        }

        if (!isPlaying) {
          if (!video.paused) {
            video.pause();
          }
          if (video.playbackRate !== 1) {
            video.playbackRate = 1;
          }
          if (video.readyState >= 1 && (forceSeek || Math.abs(video.currentTime - mapped.time) > 0.04)) {
            video.currentTime = mapped.time;
          }
          drawBlurredBackdrop();
          return;
        }

        // 播放状态：确保 video 正在运行
        if (video.paused && video.readyState >= 2) {
          void video.play().catch(() => {
            // 浏览器可能暂时拒绝自动播放，下一帧重试
          });
        }

        if (video.readyState >= 1) {
          const drift = video.currentTime - mapped.time;
          const absDrift = Math.abs(drift);
          const nowMs = performance.now();

          if (forceSeek || (absDrift > 0.12 && nowMs - lastSeekAtRef.current > 220)) {
            video.playbackRate = 1;
            video.currentTime = mapped.time;
            lastSeekAtRef.current = nowMs;
          } else if (absDrift > 0.03) {
            // 轻柔微调视频速率追平音频时钟，避免画面频繁跳帧
            const adjust = drift > 0 ? -0.04 : 0.04;
            video.playbackRate = 1 + adjust;
          } else if (video.playbackRate !== 1) {
            video.playbackRate = 1;
          }
        }

        drawBlurredBackdrop();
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
      <div className="mv-stage" aria-label="春日影 MV 画面">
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
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          onError={() => onVideoError?.()}
        />
      </div>
    );
  },
);

MvStage.displayName = 'MvStage';
