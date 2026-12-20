import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FiveTrackEngine,
  type AudioMetrics,
  type EngineLoadProgress,
  type EngineLoadStatus,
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

  const slidersRef = useRef<SliderValues>(sliders);
  const isPlayingRef = useRef<boolean>(false);
  const lastUiTimeUpdateRef = useRef<number>(0);
  const isScrubbingTimelineRef = useRef<boolean>(false);
  const lastAudioScrubMsRef = useRef<number>(0);

  const teamOrientation = useTeamOrientation();

  const effectiveSemitones = useMemo(() => computeEffectiveSemitones(sliders), [sliders]);
  const expressions = useMemo(() => {
    const map = {} as Record<MemberId, ExpressionKey>;
    for (const id of MEMBER_IDS) {
      map[id] = getExpressionKey(effectiveSemitones[id]);
    }
    return map;
  }, [effectiveSemitones]);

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
      setCurrentTime(engine.getDuration());
      mvStageRef.current?.syncToAudioTime(engine.getDuration(), false, true);
    });
    engineRef.current = engine;

    return () => {
      void engine.dispose();
      engineRef.current = null;
    };
  }, []);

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
        isPlayingRef.current = true;
        setIsPlaying(true);
        setCurrentTime(audioT);
        mvStageRef.current?.syncToAudioTime(audioT, true, true);
      } catch (err) {
        isPlayingRef.current = false;
        setIsPlaying(false);
        setLoadStatus('error');
        setErrorMessage(err instanceof Error ? err.message : '音频加载失败，请重试');
      }
    },
    [],
  );

  const handleTogglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;

    if (engine.isPlaying()) {
      const t = engine.getHeardAudioTime();
      recorderRef.current.abortForPause();
      setIsReplaying(false);
      engine.pause();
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
  }, [ensureLoadedAndPlay]);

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
    [duration],
  );

  const handleSeekCommit = useCallback(
    (targetAudioTime: number) => {
      isScrubbingTimelineRef.current = false;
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
    [duration],
  );

  const handleReplayLast = useCallback(() => {
    const started = recorderRef.current.startReplay();
    if (!started) return;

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
  }, [applySlidersImmediate, ensureLoadedAndPlay]);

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
            onVideoPlaying={() => engineRef.current?.ensureRunning()}
            onVideoError={() => {
              setLoadStatus('error');
              setErrorMessage('MV 视频加载失败，请检查本地服务后重试');
            }}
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
