import React, { useEffect, useRef, useState } from 'react';
import { CHORUS_MARKERS } from '../core/constants';
import { clamp, formatTime } from '../core/pitchMath';

interface ControlBarProps {
  isPlaying: boolean;
  isLoading: boolean;
  isReplaying: boolean;
  hasLastAction: boolean;
  currentTime: number;
  duration: number;
  onTogglePlay: () => void;
  onReplayLast: () => void;
  onSeekPreview: (targetAudioTime: number) => void;
  onSeekCommit: (targetAudioTime: number) => void;
}

/**
 * 樱粉控制条：播放/暂停、上一步、当前时间、带副歌 1/2 可点击标记的进度条、总时长
 */
export const ControlBar: React.FC<ControlBarProps> = ({
  isPlaying,
  isLoading,
  isReplaying,
  hasLastAction,
  currentTime,
  duration,
  onTogglePlay,
  onReplayLast,
  onSeekPreview,
  onSeekCommit,
}) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [draggingTime, setDraggingTime] = useState<number | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const lastDragTimeRef = useRef<number>(0);
  const cleanupWindowListenersRef = useRef<(() => void) | null>(null);

  const safeDuration = duration > 0 ? duration : 257.514333;
  const shownTime = draggingTime !== null ? draggingTime : currentTime;
  const progressPct = clamp((shownTime / safeDuration) * 100, 0, 100);

  const safeDurationRef = useRef<number>(safeDuration);
  safeDurationRef.current = safeDuration;
  const onSeekPreviewRef = useRef(onSeekPreview);
  onSeekPreviewRef.current = onSeekPreview;
  const onSeekCommitRef = useRef(onSeekCommit);
  onSeekCommitRef.current = onSeekCommit;

  const clientXToTime = (clientX: number): number => {
    const el = barRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    return ratio * safeDurationRef.current;
  };

  useEffect(() => {
    return () => {
      cleanupWindowListenersRef.current?.();
      cleanupWindowListenersRef.current = null;
    };
  }, []);

  const endActiveDrag = (finalT: number, pointerId?: number) => {
    if (activePointerIdRef.current === null) return;
    if (typeof pointerId === 'number' && activePointerIdRef.current !== pointerId) return;
    const capturedId = activePointerIdRef.current;
    activePointerIdRef.current = null;
    cleanupWindowListenersRef.current?.();
    cleanupWindowListenersRef.current = null;
    setDraggingTime(null);
    const barEl = barRef.current;
    if (barEl) {
      try {
        if (barEl.hasPointerCapture(capturedId)) {
          barEl.releasePointerCapture(capturedId);
        }
      } catch {
        // ignore iOS WebKit capture release errors
      }
    }
    onSeekCommitRef.current(finalT);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // 忽略直接点在副歌文字按钮上的事件
    if ((e.target as HTMLElement).closest('.chorus-marker-btn')) return;
    e.preventDefault();

    // 若上一次拖拽异常未释放，先清理
    if (activePointerIdRef.current !== null) {
      cleanupWindowListenersRef.current?.();
      cleanupWindowListenersRef.current = null;
    }

    const pointerId = e.pointerId;
    activePointerIdRef.current = pointerId;
    try {
      e.currentTarget.setPointerCapture(pointerId);
    } catch {
      // iOS 部分版本在特定手势下可能抛出 NotFoundError，依赖 window 监听兜底
    }

    const onWindowMove = (ev: PointerEvent) => {
      if (activePointerIdRef.current !== ev.pointerId) return;
      ev.preventDefault();
      const t = clientXToTime(ev.clientX);
      lastDragTimeRef.current = t;
      setDraggingTime(t);
      onSeekPreviewRef.current(t);
    };

    const onWindowUp = (ev: PointerEvent) => {
      if (activePointerIdRef.current !== ev.pointerId) return;
      const finalT = clientXToTime(ev.clientX);
      endActiveDrag(finalT, ev.pointerId);
    };

    const onWindowCancel = (ev: PointerEvent) => {
      if (activePointerIdRef.current !== ev.pointerId) return;
      endActiveDrag(lastDragTimeRef.current, ev.pointerId);
    };

    const onWindowBlur = () => {
      endActiveDrag(lastDragTimeRef.current);
    };

    window.addEventListener('pointermove', onWindowMove, { passive: false });
    window.addEventListener('pointerup', onWindowUp);
    window.addEventListener('pointercancel', onWindowCancel);
    window.addEventListener('blur', onWindowBlur);
    cleanupWindowListenersRef.current = () => {
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('pointercancel', onWindowCancel);
      window.removeEventListener('blur', onWindowBlur);
    };

    const t = clientXToTime(e.clientX);
    lastDragTimeRef.current = t;
    setDraggingTime(t);
    onSeekPreviewRef.current(t);
  };

  return (
    <div className="control-bar" role="region" aria-label="播放控制栏">
      <button
        type="button"
        className={`play-btn ${isPlaying ? 'is-playing' : ''}`}
        onClick={onTogglePlay}
        disabled={isLoading}
        aria-label={isPlaying ? '暂停播放' : '开始播放'}
        title={isPlaying ? '暂停' : '播放'}
      >
        {isLoading ? (
          <span className="btn-spinner" aria-hidden="true" />
        ) : isPlaying ? (
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
            <rect x="6" y="5" width="4.2" height="14" rx="1.2" />
            <rect x="13.8" y="5" width="4.2" height="14" rx="1.2" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
            <path d="M7.5 4.8L19 12L7.5 19.2V4.8Z" />
          </svg>
        )}
      </button>

      <button
        type="button"
        className={`undo-btn ${isReplaying ? 'is-replaying' : ''}`}
        onClick={onReplayLast}
        disabled={!hasLastAction}
        title={hasLastAction ? '重演刚才的操作与变调' : '尚无操作记录'}
      >
        {isReplaying ? '回放中' : '上一步'}
      </button>

      <span className="time-text time-current" data-testid="current-time">
        {formatTime(shownTime)}
      </span>

      <div
        ref={barRef}
        className="timeline-wrap"
        onPointerDown={handlePointerDown}
        role="slider"
        aria-label="播放进度条"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(shownTime)}
      >
        <div className="chorus-layer">
          {CHORUS_MARKERS.map((marker) => {
            const leftPct = clamp((marker.audioTime / safeDuration) * 100, 0, 100);
            return (
              <button
                key={marker.id}
                type="button"
                className="chorus-marker-btn"
                style={{ left: `${leftPct}%` }}
                data-chorus-id={marker.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onSeekCommit(marker.audioTime);
                }}
                title={`跳转到${marker.label}（${formatTime(marker.audioTime)}）`}
              >
                <span className="chorus-label">{marker.label}</span>
                <span className="chorus-tick" aria-hidden="true" />
              </button>
            );
          })}
        </div>

        <div className="timeline-track">
          <div className="timeline-fill" style={{ width: `${progressPct}%` }} />
          <div className="timeline-thumb" style={{ left: `${progressPct}%` }} />
        </div>
      </div>

      <span className="time-text time-total" data-testid="total-time">
        {formatTime(safeDuration)}
      </span>
    </div>
  );
};
