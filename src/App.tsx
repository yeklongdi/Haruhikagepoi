import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FiveTrackEngine,
  type AudioMetrics,
  type EngineLoadProgress,
  type EngineLoadStatus,
  type StretchQualityProfile,
} from './audio/FiveTrackEngine';
import {
  DEFAULT_AUDIO_DURATION,
  EXPRESSION_KEYS,
  MEMBER_IDS,
  MEMBERS,
  createZeroSliderValues,
  getAvatarUrl,
  type ExpressionKey,
  type MemberId,
  type SliderId,
  type SliderValues,
} from './core/constants';
import { GestureRecorder } from './core/gestureRecorder';
import {
  computeEffectiveSemitones,
  getExpressionKey,
  getSakuraBloom,
} from './core/pitchMath';
import { ControlBar } from './components/ControlBar';
import { LoadOverlay } from './components/LoadOverlay';
import { MvStage, type MvStageHandle } from './components/MvStage';
import { MemberRheostat, TeamRheostat } from './components/RheostatSlider';

interface DebugApi {
  getState: () => {
    loadStatus: EngineLoadStatus;
    isPlaying: boolean;
    isReplaying: boolean;
    hasLastAction: boolean;
    lastActionSummary: {
      startAudioTime: number;
      endAudioTime: number;
      duration: number;
      trackIds: string[];
    } | null;
    audioTime: number;
    duration: number;
    mvTime: number;
    mvDuration: number;
    mvSyncDeltaSec: number;
    mvMuted: boolean;
    mvHasFrame: boolean;
    mvHoldingLastFrame: boolean;
    sliders: SliderValues;
    effectiveSemitones: Record<MemberId, number>;
    expressions: Record<MemberId, ExpressionKey>;
    blooms: Record<SliderId, number>;
    preloadedAvatarsCount: number;
    qualityProfile: StretchQualityProfile;
    activeStretchCount: number;
    audioMetrics: AudioMetrics;
  };
  setSliders: (partial: Partial<SliderValues>) => void;
  seek: (audioTime: number) => void;
  play: (fromAudioTime?: number) => Promise<void>;
  pause: () => void;
  replayLast: () => void;
  setDebugTrackGains: (gains: Partial<Record<MemberId, number>>) => void;
  dispatchPointerGesture: (
    type: 'down' | 'move' | 'up',
    pointerId: number,
    sliderId: SliderId,
    value: number,
    overrideAudioTime?: number,
  ) => void;
}

declare global {
  interface Window {
    __HARUHIKAGE_DEBUG__?: DebugApi;
  }
}

/**
 * 监听当前是否为「手机竖屏或短屏手机横屏」布局，决定全队滑块方向
 * 电脑端为 vertical；手机竖屏(max-width:767px)和手机横屏(landscape & max-height:560px)为 horizontal
 */
function useTeamOrientation(): 'vertical' | 'horizontal' {
  const getOrientation = (): 'vertical' | 'horizontal' => {
    if (typeof window === 'undefined') return 'vertical';
    const w = window.innerWidth;
    const h = window.innerHeight;
    const isPortraitPhone = w <= 767 && h >= w;
    const isLandscapePhone = w > h && (h <= 560 || w <= 960);
    return isPortraitPhone || isLandscapePhone ? 'horizontal' : 'vertical';
  };

  const [orientation, setOrientation] = useState<'vertical' | 'horizontal'>(getOrientation);

  useEffect(() => {
    const update = () => setOrientation(getOrientation());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return orientation;
}

export const App: React.FC = () => {
  const engineRef = useRef<FiveTrackEngine | null>(null);
  const recorderRef = useRef<GestureRecorder>(new GestureRecorder());
  const mvStageRef = useRef<MvStageHandle | null>(null);
  const preloadedImgsRef = useRef<HTMLImageElement[]>([]);

  const [loadStatus, setLoadStatus] = useState<EngineLoadStatus>('idle');
  const [loadProgress, setLoadProgress] = useState<EngineLoadProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [hasLastAction, setHasLastAction] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(DEFAULT_AUDIO_DURATION);
  const [sliders, setSliders] = useState<SliderValues>(createZeroSliderValues);
  const [preloadedCount, setPreloadedCount] = useState(0);
  const [audioNotice, setAudioNotice] = useState<{
    type: 'info' | 'warn';
    text: string;
    actionLabel?: string;
  } | null>(null);

  const slidersRef = useRef<SliderValues>(sliders);
  const isPlayingRef = useRef<boolean>(false);
  const lastUiTimeUpdateRef = useRef<number>(0);
  const isScrubbingTimelineRef = useRef<boolean>(false);
  const lastAudioScrubMsRef = useRef<number>(0);
  const lastScrubEventMsRef = useRef<number>(0);
  const healthPrevWallMsRef = useRef<number>(0);
  const healthPrevAudioRef = useRef<number>(0);
  const slowStreakRef = useRef<number>(0);
  const suspendedSinceMsRef = useRef<number>(0);
  const noticeTimerRef = useRef<number | null>(null);

  const teamOrientation = useTeamOrientation();

  const effectiveSemitones = useMemo(() => computeEffectiveSemitones(sliders), [sliders]);
  const expressions = useMemo(() => {
    const map = {} as Record<MemberId, ExpressionKey>;
    for (const id of MEMBER_IDS) {
      map[id] = getExpressionKey(effectiveSemitones[id]);
    }
    return map;
  }, [effectiveSemitones]);

  const resetHealthBaseline = useCallback(() => {
    healthPrevWallMsRef.current = 0;
    healthPrevAudioRef.current = 0;
    slowStreakRef.current = 0;
    suspendedSinceMsRef.current = 0;
  }, []);

  const showTimedInfoNotice = useCallback((text: string, durationMs = 4500) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setAudioNotice({ type: 'info', text });
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setAudioNotice((prev) => (prev?.type === 'info' ? null : prev));
    }, durationMs);
  }, []);

  const applySlidersImmediate = useCallback((next: SliderValues) => {
    slidersRef.current = next;
    setSliders(next);
    engineRef.current?.setEffectiveSemitones(computeEffectiveSemitones(next));
  }, []);

  // 初始化五轨音频引擎（只在挂载时创建一次）
  useEffect(() => {
    const engine = new FiveTrackEngine();
    engine.setOnEnded(() => {
      isPlayingRef.current = false;
      setIsPlaying(false);
      setIsReplaying(false);
      recorderRef.current.abortForPause();
      resetHealthBaseline();
      setAudioNotice(null);
      setCurrentTime(engine.getDuration());
      mvStageRef.current?.syncToAudioTime(engine.getDuration(), false, true);
    });
    engineRef.current = engine;

    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
      void engine.dispose();
      engineRef.current = null;
    };
  }, [resetHealthBaseline]);

  // 播放期间的音频健康自检：过载自动切换轻载变调档，挂起/异常提供一键恢复
  useEffect(() => {
    if (!isPlaying || loadStatus !== 'ready') {
      resetHealthBaseline();
      return;
    }
    const id = window.setInterval(() => {
      const engine = engineRef.current;
      if (!engine || !engine.isPlaying() || isScrubbingTimelineRef.current || document.hidden) {
        resetHealthBaseline();
        return;
      }
      const nowMs = performance.now();
      const ctxState = engine.getContextState();
      if (ctxState !== 'running') {
        if (suspendedSinceMsRef.current === 0) {
          suspendedSinceMsRef.current = nowMs;
        } else if (nowMs - suspendedSinceMsRef.current > 1200) {
          setAudioNotice({
            type: 'warn',
            text: '音频被浏览器暂停，点击恢复声音',
            actionLabel: '恢复声音',
          });
        }
        healthPrevWallMsRef.current = 0;
        return;
      }
      suspendedSinceMsRef.current = 0;

      const audioT = engine.getHeardAudioTime();
      if (healthPrevWallMsRef.current === 0) {
        healthPrevWallMsRef.current = nowMs;
        healthPrevAudioRef.current = audioT;
        return;
      }

      const wallDelta = (nowMs - healthPrevWallMsRef.current) / 1000;
      if (wallDelta < 1.4) return;
      if (wallDelta > 3.5) {
        healthPrevWallMsRef.current = nowMs;
        healthPrevAudioRef.current = audioT;
        slowStreakRef.current = 0;
        return;
      }

      const audioDelta = audioT - healthPrevAudioRef.current;
      healthPrevWallMsRef.current = nowMs;
      healthPrevAudioRef.current = audioT;

      const rate = audioDelta / wallDelta;
      if (rate < 0.8) {
        slowStreakRef.current += 1;
      } else {
        slowStreakRef.current = 0;
        setAudioNotice((prev) => (prev?.type === 'warn' ? null : prev));
      }

      if (slowStreakRef.current >= 2) {
        if (engine.getQualityProfile() === 'balanced') {
          slowStreakRef.current = 0;
          healthPrevWallMsRef.current = 0;
          void engine.downgradeQualityProfile().then((changed) => {
            if (changed) {
              showTimedInfoNotice('检测到当前设备音频负载较高，已自动切换轻载变调模式');
            }
          });
        } else if (rate < 0.72 || audioDelta < 0.05) {
          setAudioNotice({
            type: 'warn',
            text: '设备音频输出似乎异常（可能静音或声卡占用）',
            actionLabel: '尝试恢复',
          });
        }
      }
    }, 800);

    return () => window.clearInterval(id);
  }, [isPlaying, loadStatus, resetHealthBaseline, showTimedInfoNotice]);

  // 预加载全部 35 张角色表情头像，确保拖动切图零闪烁、零破图
  useEffect(() => {
    let loaded = 0;
    const imgs: HTMLImageElement[] = [];
    for (const member of MEMBERS) {
      for (const expr of EXPRESSION_KEYS) {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => {
          loaded += 1;
          setPreloadedCount(loaded);
        };
        img.src = getAvatarUrl(member.id, expr);
        imgs.push(img);
      }
    }
    preloadedImgsRef.current = imgs;
  }, []);

  // 驱动 MV 同步、UI 进度与「上一步」回放的主帧循环
  useEffect(() => {
    let rafId = 0;

    const tick = (nowMs: number) => {
      const engine = engineRef.current;
      if (engine) {
        const playing = engine.isPlaying();
        const audioT = engine.getHeardAudioTime();

        if (playing && recorderRef.current.isReplaying()) {
          const step = recorderRef.current.stepReplay(audioT);
          if (step) {
            applySlidersImmediate(step.values);
            if (step.finished) {
              setIsReplaying(false);
            }
          }
        }

        // 看门狗：防止极端移动端浏览器丢 pointerup 导致 isScrubbingTimelineRef 卡死永久屏蔽 MV 同步
        if (isScrubbingTimelineRef.current && nowMs - lastScrubEventMsRef.current > 2500) {
          isScrubbingTimelineRef.current = false;
        }

        if (!isScrubbingTimelineRef.current) {
          mvStageRef.current?.syncToAudioTime(audioT, playing, false);

          if (playing && nowMs - lastUiTimeUpdateRef.current >= 50) {
            lastUiTimeUpdateRef.current = nowMs;
            setCurrentTime(audioT);
          }
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [applySlidersImmediate]);

  const ensureLoadedAndPlay = useCallback(
    async (fromAudioTime?: number) => {
      const engine = engineRef.current;
      if (!engine) return;

      try {
        await engine.unlock();
        if (engine.getLoadStatus() !== 'ready') {
          setLoadStatus('loading');
          setErrorMessage(null);
          await engine.load((progress) => setLoadProgress(progress));
          setDuration(engine.getDuration());
          setLoadStatus('ready');
        }
        await engine.play(fromAudioTime);
        // 同步当前滑块值进引擎（播放完毕后再播或暂停时预调后开播均保留滑块）
        engine.setEffectiveSemitones(computeEffectiveSemitones(slidersRef.current));

        const audioT = engine.getHeardAudioTime();
        resetHealthBaseline();
        isPlayingRef.current = true;
        setIsPlaying(true);
        setCurrentTime(audioT);
        mvStageRef.current?.syncToAudioTime(audioT, true, true);
      } catch (err) {
        resetHealthBaseline();
        isPlayingRef.current = false;
        setIsPlaying(false);
        setLoadStatus('error');
        setErrorMessage(err instanceof Error ? err.message : '音频加载失败，请重试');
      }
    },
    [resetHealthBaseline],
  );

  const handleTogglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;

    if (engine.isPlaying()) {
      const t = engine.getHeardAudioTime();
      recorderRef.current.abortForPause();
      setIsReplaying(false);
      engine.pause();
      resetHealthBaseline();
      setAudioNotice(null);
      isPlayingRef.current = false;
      setIsPlaying(false);
      setCurrentTime(t);
      mvStageRef.current?.syncToAudioTime(t, false, true);
    } else {
      // 严格先在用户点击同步上下文内解锁 AudioContext 与 iOS Playback 会话，再解锁 MV 视频流
      engine.unlockSync();
      mvStageRef.current?.unlockFromGesture();
      void ensureLoadedAndPlay();
    }
  }, [ensureLoadedAndPlay, resetHealthBaseline]);

  const handleRecoverAudio = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    engine.unlockSync();
    engine.ensureRunning();
    if (engine.isPlaying()) {
      engine.seek(engine.getHeardAudioTime());
    }
    resetHealthBaseline();
    setAudioNotice(null);
  }, [resetHealthBaseline]);

  const handleVideoPlaying = useCallback(() => {
    engineRef.current?.ensureRunning();
  }, []);

  const handleVideoError = useCallback(() => {
    setLoadStatus('error');
    setErrorMessage('MV 视频加载失败，请检查本地服务后重试');
  }, []);

  const handleRetryLoad = useCallback(() => {
    engineRef.current?.unlockSync();
    mvStageRef.current?.unlockFromGesture();
    void ensureLoadedAndPlay();
  }, [ensureLoadedAndPlay]);

  const handleSeekPreview = useCallback(
    (targetAudioTime: number) => {
      const engine = engineRef.current;
      const clamped = Math.max(0, Math.min(duration, targetAudioTime));
      isScrubbingTimelineRef.current = true;
      lastScrubEventMsRef.current = performance.now();
      resetHealthBaseline();

      // 回放中手动拖拽进度：退出自动轨迹，保留滑块与原历史
      if (recorderRef.current.isReplaying()) {
        recorderRef.current.cancelReplay();
        setIsReplaying(false);
      }

      const playing = engine?.isPlaying() ?? false;
      if (engine) {
        if (playing) {
          engine.ensureRunning();
        }
        const nowMs = performance.now();
        if (nowMs - lastAudioScrubMsRef.current >= 90) {
          lastAudioScrubMsRef.current = nowMs;
          engine.seek(clamped);
        }
      }
      mvStageRef.current?.scrubToAudioTime(clamped, playing);
      setCurrentTime(clamped);
    },
    [duration, resetHealthBaseline],
  );

  const handleSeekCommit = useCallback(
    (targetAudioTime: number) => {
      isScrubbingTimelineRef.current = false;
      resetHealthBaseline();
      const engine = engineRef.current;
      const clamped = Math.max(0, Math.min(duration, targetAudioTime));

      // 回放中手动跳转进度或点副歌：退出自动轨迹，保留滑块与原历史
      if (recorderRef.current.isReplaying()) {
        recorderRef.current.cancelReplay();
        setIsReplaying(false);
      }

      const playing = engine?.isPlaying() ?? false;
      if (engine) {
        if (playing) {
          engine.ensureRunning();
        }
        engine.seek(clamped);
        lastAudioScrubMsRef.current = performance.now();
      }
      mvStageRef.current?.commitSeekToAudioTime(clamped, playing);
      setCurrentTime(clamped);
    },
    [duration, resetHealthBaseline],
  );

  const handleReplayLast = useCallback(() => {
    const started = recorderRef.current.startReplay();
    if (!started) return;

    resetHealthBaseline();
    applySlidersImmediate(started.initialValues);
    setIsReplaying(true);

    const engine = engineRef.current;
    if (!engine) return;

    if (engine.getLoadStatus() !== 'ready') {
      engine.unlockSync();
      mvStageRef.current?.unlockFromGesture();
      void ensureLoadedAndPlay(started.startAudioTime);
      return;
    }

    if (engine.isPlaying()) {
      engine.ensureRunning();
      engine.seek(started.startAudioTime);
      mvStageRef.current?.syncToAudioTime(started.startAudioTime, true, true);
    } else {
      engine.unlockSync();
      mvStageRef.current?.unlockFromGesture();
      void ensureLoadedAndPlay(started.startAudioTime);
    }
    setCurrentTime(started.startAudioTime);
  }, [applySlidersImmediate, ensureLoadedAndPlay, resetHealthBaseline]);

  const handleSliderDragStart = useCallback(
    (pointerId: number, sliderId: SliderId, value: number) => {
      const engine = engineRef.current;
      if (engine?.isPlaying()) {
        engine.ensureRunning();
      }
      const audioT = engine ? engine.getHeardAudioTime() : currentTime;
      const playing = engine ? engine.isPlaying() : isPlayingRef.current;

      const snapshotBefore: SliderValues = { ...slidersRef.current };
      const res = recorderRef.current.pointerDown(
        pointerId,
        sliderId,
        audioT,
        snapshotBefore,
        playing,
      );
      if (res.tookOverReplay) {
        setIsReplaying(false);
      }

      const next: SliderValues = { ...slidersRef.current, [sliderId]: value };
      applySlidersImmediate(next);
      recorderRef.current.pointerMove(pointerId, value, audioT);
    },
    [applySlidersImmediate, currentTime],
  );

  const handleSliderDragMove = useCallback(
    (pointerId: number, sliderId: SliderId, value: number) => {
      const engine = engineRef.current;
      if (engine?.isPlaying()) {
        engine.ensureRunning();
      }
      const audioT = engine ? engine.getHeardAudioTime() : currentTime;
      const next: SliderValues = { ...slidersRef.current, [sliderId]: value };
      applySlidersImmediate(next);
      recorderRef.current.pointerMove(pointerId, value, audioT);
    },
    [applySlidersImmediate, currentTime],
  );

  const handleSliderDragEnd = useCallback(
    (pointerId: number, sliderId: SliderId, value: number) => {
      const engine = engineRef.current;
      if (engine?.isPlaying()) {
        engine.ensureRunning();
      }
      const audioT = engine ? engine.getHeardAudioTime() : currentTime;
      const next: SliderValues = { ...slidersRef.current, [sliderId]: value };
      applySlidersImmediate(next);
      const committed = recorderRef.current.pointerUp(pointerId, value, audioT);
      if (committed) {
        setHasLastAction(true);
      }
    },
    [applySlidersImmediate, currentTime],
  );

  // 暴露只读与受控测试探针给本地验收脚本
  useEffect(() => {
    window.__HARUHIKAGE_DEBUG__ = {
      getState: () => {
        const engine = engineRef.current;
        const mv = mvStageRef.current;
        const audioT = engine ? engine.getHeardAudioTime() : 0;
        const mvT = mv ? mv.getCurrentMvTime() : 0;
        const mvDur = mv ? mv.getMvDuration() : 0;
        const expectedMv = Math.min(Math.max(0, mvDur - 0.04), audioT + 0.9849);
        const eff = computeEffectiveSemitones(slidersRef.current);
        const exprs = {} as Record<MemberId, ExpressionKey>;
        const blooms = {} as Record<SliderId, number>;
        for (const id of MEMBER_IDS) {
          exprs[id] = getExpressionKey(eff[id]);
          blooms[id] = getSakuraBloom(slidersRef.current[id]);
        }
        blooms.team = getSakuraBloom(slidersRef.current.team);
        const last = recorderRef.current.getLastAction();
        return {
          loadStatus: engine ? engine.getLoadStatus() : 'idle',
          isPlaying: engine ? engine.isPlaying() : false,
          isReplaying: recorderRef.current.isReplaying(),
          hasLastAction: last !== null,
          lastActionSummary: last
            ? {
                startAudioTime: last.startAudioTime,
                endAudioTime: last.endAudioTime,
                duration: last.duration,
                trackIds: Object.keys(last.tracks),
              }
            : null,
          audioTime: audioT,
          duration: engine ? engine.getDuration() : duration,
          mvTime: mvT,
          mvDuration: mvDur,
          mvSyncDeltaSec: mvT - expectedMv,
          mvMuted: mv ? mv.isMuted() : true,
          mvHasFrame: mv ? mv.hasVideoFrame() : false,
          mvHoldingLastFrame: mv ? mv.isHoldingLastFrame() : false,
          sliders: { ...slidersRef.current },
          effectiveSemitones: eff,
          expressions: exprs,
          blooms,
          preloadedAvatarsCount: preloadedCount,
          qualityProfile: engine ? engine.getQualityProfile() : 'balanced',
          activeStretchCount: engine ? engine.getActiveStretchCount() : 0,
          audioMetrics: engine
            ? engine.getAudioMetrics()
            : {
                rms: 0,
                peak: 0,
                peakFrequencyHz: 0,
                spectralCentroidHz: 0,
                contextState: 'suspended',
                sampleRate: 48000,
                outputLatencySec: 0,
                workletLatencySec: 0,
                qualityProfile: 'balanced',
                activeStretchCount: 0,
              },
        };
      },
      setSliders: (partial) => {
        applySlidersImmediate({ ...slidersRef.current, ...partial });
      },
      seek: (audioTime) => handleSeekCommit(audioTime),
      play: (fromAudioTime) => ensureLoadedAndPlay(fromAudioTime),
      pause: () => {
        const engine = engineRef.current;
        if (!engine) return;
        const t = engine.getHeardAudioTime();
        recorderRef.current.abortForPause();
        setIsReplaying(false);
        engine.pause();
        isPlayingRef.current = false;
        setIsPlaying(false);
        setCurrentTime(t);
        mvStageRef.current?.syncToAudioTime(t, false, true);
      },
      replayLast: () => handleReplayLast(),
      setDebugTrackGains: (gains) => {
        engineRef.current?.setDebugTrackGains(gains);
      },
      dispatchPointerGesture: (type, pointerId, sliderId, value, overrideAudioTime) => {
        const engine = engineRef.current;
        const audioT =
          typeof overrideAudioTime === 'number'
            ? overrideAudioTime
            : engine
              ? engine.getHeardAudioTime()
              : currentTime;
        const playing = engine ? engine.isPlaying() : isPlayingRef.current;
        if (type === 'down') {
          const snapshotBefore = { ...slidersRef.current };
          const res = recorderRef.current.pointerDown(
            pointerId,
            sliderId,
            audioT,
            snapshotBefore,
            playing,
          );
          if (res.tookOverReplay) setIsReplaying(false);
          applySlidersImmediate({ ...slidersRef.current, [sliderId]: value });
          recorderRef.current.pointerMove(pointerId, value, audioT);
        } else if (type === 'move') {
          applySlidersImmediate({ ...slidersRef.current, [sliderId]: value });
          recorderRef.current.pointerMove(pointerId, value, audioT);
        } else {
          applySlidersImmediate({ ...slidersRef.current, [sliderId]: value });
          const committed = recorderRef.current.pointerUp(pointerId, value, audioT);
          if (committed) setHasLastAction(true);
        }
      },
    };
    return () => {
      delete window.__HARUHIKAGE_DEBUG__;
    };
  }, [
    applySlidersImmediate,
    currentTime,
    duration,
    ensureLoadedAndPlay,
    handleReplayLast,
    handleSeekCommit,
    preloadedCount,
  ]);

  return (
    <main className="app-shell">
      <div className={`player-card layout-${teamOrientation}`}>
        <div className="media-column">
          <MvStage
            ref={mvStageRef}
            onVideoPlaying={handleVideoPlaying}
            onVideoError={handleVideoError}
            overlayNotice={
              audioNotice ? (
                <div
                  className={`audio-health-pill is-${audioNotice.type}`}
                  role="status"
                  aria-live="polite"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="audio-health-text">{audioNotice.text}</span>
                  {audioNotice.actionLabel && (
                    <button
                      type="button"
                      className="audio-health-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRecoverAudio();
                      }}
                    >
                      {audioNotice.actionLabel}
                    </button>
                  )}
                </div>
              ) : null
            }
          />
          <ControlBar
            isPlaying={isPlaying}
            isLoading={loadStatus === 'loading'}
            isReplaying={isReplaying}
            hasLastAction={hasLastAction}
            currentTime={currentTime}
            duration={duration}
            onTogglePlay={handleTogglePlay}
            onReplayLast={handleReplayLast}
            onSeekPreview={handleSeekPreview}
            onSeekCommit={handleSeekCommit}
          />
        </div>

        <section
          className={`rheostat-column orientation-${teamOrientation}`}
          aria-label="成员与全队变阻器面板"
        >
          <div className="rheostat-grid">
            {MEMBERS.map((member) => (
              <MemberRheostat
                key={member.id}
                sliderId={member.id}
                member={member}
                value={sliders[member.id]}
                effectiveSemitones={effectiveSemitones[member.id]}
                expressionKey={expressions[member.id]}
                onPointerDragStart={handleSliderDragStart}
                onPointerDragMove={handleSliderDragMove}
                onPointerDragEnd={handleSliderDragEnd}
              />
            ))}

            {teamOrientation === 'vertical' && (
              <TeamRheostat
                sliderId="team"
                orientation="vertical"
                value={sliders.team}
                onPointerDragStart={handleSliderDragStart}
                onPointerDragMove={handleSliderDragMove}
                onPointerDragEnd={handleSliderDragEnd}
              />
            )}
          </div>

          {teamOrientation === 'horizontal' && (
            <TeamRheostat
              sliderId="team"
              orientation="horizontal"
              value={sliders.team}
              onPointerDragStart={handleSliderDragStart}
              onPointerDragMove={handleSliderDragMove}
              onPointerDragEnd={handleSliderDragEnd}
            />
          )}
        </section>

        <LoadOverlay
          status={loadStatus}
          progress={loadProgress}
          errorMessage={errorMessage}
          onRetry={handleRetryLoad}
        />
      </div>
    </main>
  );
};

export default App;
