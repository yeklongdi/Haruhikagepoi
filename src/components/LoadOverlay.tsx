import React from 'react';
import type { EngineLoadProgress, EngineLoadStatus } from '../audio/FiveTrackEngine';
import { TEAM_SAKURA_URL } from '../core/constants';

interface LoadOverlayProps {
  status: EngineLoadStatus;
  progress: EngineLoadProgress | null;
  errorMessage: string | null;
  onRetry: () => void;
}

/**
 * 轻盈樱花粉加载与失败重试遮罩（仅在加载中或加载失败时显示）
 */
export const LoadOverlay: React.FC<LoadOverlayProps> = ({
  status,
  progress,
  errorMessage,
  onRetry,
}) => {
  if (status !== 'loading' && status !== 'error') return null;

  const pct = progress ? Math.round(progress.fraction * 100) : 0;

  return (
    <div
      className={`load-overlay ${status === 'error' ? 'is-error' : ''}`}
      role={status === 'error' ? 'alert' : 'status'}
      aria-live="polite"
    >
      <div className="load-card">
        {status === 'loading' ? (
          <>
            <div className="load-sakura-spin" aria-hidden="true">
              <img src={TEAM_SAKURA_URL} alt="" width="40" height="40" />
            </div>
            <p className="load-title">正在准备五条独立音轨…</p>
            <p className="load-sub">
              {progress?.currentTrackLabel ?? '初始化实时定速变调引擎'}
            </p>
            <div className="load-progress-bar">
              <div className="load-progress-fill" style={{ width: `${pct}%` }} />
            </div>
            <span className="load-pct">{pct}%</span>
          </>
        ) : (
          <>
            <p className="load-title error-title">音轨加载失败</p>
            <p className="load-sub">{errorMessage ?? '请检查本地服务或稍后重试'}</p>
            <button type="button" className="retry-btn" onClick={onRetry}>
              重试加载
            </button>
          </>
        )}
      </div>
    </div>
  );
};
