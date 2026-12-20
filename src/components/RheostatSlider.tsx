import React, { useRef, useState } from 'react';
import {
  SLIDER_MAX,
  SLIDER_MIN,
  TEAM_COLOR,
  getAvatarUrl,
  type ExpressionKey,
  type MemberConfig,
  type SliderId,
} from '../core/constants';
import {
  clamp,
  formatSemitoneDisplay,
  getSakuraBloom,
  snapSliderValue,
} from '../core/pitchMath';
import { MemberSakuraBloom, TeamSakuraKnob } from './SakuraIcons';

interface BaseRheostatProps {
  sliderId: SliderId;
  value: number;
  onPointerDragStart: (pointerId: number, sliderId: SliderId, value: number) => void;
  onPointerDragMove: (pointerId: number, sliderId: SliderId, value: number) => void;
  onPointerDragEnd: (pointerId: number, sliderId: SliderId, value: number) => void;
}

interface MemberRheostatProps extends BaseRheostatProps {
  member: MemberConfig;
  effectiveSemitones: number;
  expressionKey: ExpressionKey;
}

interface TeamRheostatProps extends BaseRheostatProps {
  /** 电脑端为 vertical，手机竖屏/横屏为 horizontal */
  orientation: 'vertical' | 'horizontal';
}

const TICK_VALUES = [12, 9, 6, 3, 0, -3, -6, -9, -12] as const;

function calcVerticalValue(clientY: number, rect: DOMRect): number {
  const ratioFromTop = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
  const raw = SLIDER_MAX - ratioFromTop * (SLIDER_MAX - SLIDER_MIN);
  return snapSliderValue(raw);
}

function calcHorizontalValue(clientX: number, rect: DOMRect): number {
  const ratioFromLeft = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
  const raw = SLIDER_MIN + ratioFromLeft * (SLIDER_MAX - SLIDER_MIN);
  return snapSliderValue(raw);
}

/**
 * 成员独立竖向滑动变阻器
 * - 姓名旁樱花按个人值 p_i 绽放
 * - 滑钮本身就是 Q 版角色头像，位置跟随个人值 p_i
 * - 表情跟随个人与全队叠加后的实际偏移 s_i = p_i + g
 */
export const MemberRheostat: React.FC<MemberRheostatProps> = ({
  member,
  value,
  effectiveSemitones,
  expressionKey,
  onPointerDragStart,
  onPointerDragMove,
  onPointerDragEnd,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const lastValueRef = useRef<number>(value);
  const [isDragging, setIsDragging] = useState(false);

  const bloom = getSakuraBloom(value);
  // 顶部为 +12 (0%), 中线为 0 (50%), 底部为 -12 (100%)
  const topPct = ((SLIDER_MAX - value) / (SLIDER_MAX - SLIDER_MIN)) * 100;
  const fillTopPct = value >= 0 ? topPct : 50;
  const fillHeightPct = Math.abs(topPct - 50);

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // 已有另一根手指正在操作当前滑块时忽略重复绑定
    if (activePointerRef.current !== null && activePointerRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();

    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nextVal = calcVerticalValue(e.clientY, rect);

    activePointerRef.current = e.pointerId;
    lastValueRef.current = nextVal;
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    onPointerDragStart(e.pointerId, member.id, nextVal);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    e.preventDefault();
    const el = trackRef.current;
    if (!el) return;
    const nextVal = calcVerticalValue(e.clientY, el.getBoundingClientRect());
    lastValueRef.current = nextVal;
    onPointerDragMove(e.pointerId, member.id, nextVal);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    const el = trackRef.current;
    const finalVal = el ? calcVerticalValue(e.clientY, el.getBoundingClientRect()) : lastValueRef.current;
    activePointerRef.current = null;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    onPointerDragEnd(e.pointerId, member.id, finalVal);
  };

  const avatarSrc = getAvatarUrl(member.id, expressionKey);
  const displayVal = formatSemitoneDisplay(value);
  const displayEff = formatSemitoneDisplay(effectiveSemitones);

  return (
    <div
      className={`rheostat-col member-col ${isDragging ? 'is-dragging' : ''}`}
      data-slider-id={member.id}
      data-expression={expressionKey}
      style={{ '--member-color': member.color } as React.CSSProperties}
    >
      <div className="rheostat-header">
        <div className="member-title-row">
          <MemberSakuraBloom bloom={bloom} color="#F39AB4" size={16} />
          <span className="member-name" style={{ color: member.color }}>
            {member.name}
          </span>
        </div>
        <span className="member-instrument">{member.instrument}</span>
      </div>

      <div
        className="rheostat-track-area vertical"
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        role="slider"
        aria-label={`${member.name}（${member.instrument}）变阻器，当前个人 ${displayVal} 半音，实际 ${displayEff} 半音`}
        aria-orientation="vertical"
        aria-valuemin={SLIDER_MIN}
        aria-valuemax={SLIDER_MAX}
        aria-valuenow={Number(value.toFixed(2))}
      >
        <div className="rheostat-scale-left" aria-hidden="true">
          {TICK_VALUES.map((tick) => {
            const pct = ((SLIDER_MAX - tick) / (SLIDER_MAX - SLIDER_MIN)) * 100;
            return (
              <span
                key={tick}
                className={`scale-tick ${tick === 0 ? 'is-zero' : tick === 12 || tick === -12 ? 'is-edge' : ''}`}
                style={{ top: `${pct}%` }}
              />
            );
          })}
        </div>

        <div ref={trackRef} className="vertical-track">
          <div
            className="vertical-fill"
            style={{
              top: `${fillTopPct}%`,
              height: `${fillHeightPct}%`,
              backgroundColor: member.color,
            }}
          />
          <div
            className="avatar-knob-wrap"
            style={{ top: `${topPct}%` }}
            title={`${member.name}：个人 ${displayVal} / 实际 ${displayEff} 半音`}
          >
            <img
              className="avatar-knob-img"
              src={avatarSrc}
              alt={`${member.name} ${expressionKey}`}
              draggable={false}
              data-member={member.id}
              data-expr={expressionKey}
            />
          </div>
        </div>

        <div className="rheostat-scale-right" aria-hidden="true">
          <span className="scale-num" style={{ top: '0%' }}>
            +12
          </span>
          <span className="scale-num" style={{ top: '50%' }}>
            0
          </span>
          <span className="scale-num" style={{ top: '100%' }}>
            −12
          </span>
        </div>
      </div>

      <div className="rheostat-readout" style={{ color: member.color }} data-testid={`readout-${member.id}`}>
        {displayVal}
      </div>
    </div>
  );
};

/**
 * 全队五色樱花变阻器
 * - 电脑端竖放（右栏粉底突出）
 * - 手机竖屏 / 横屏横放（左 -12，中 0，右 +12）
 */
export const TeamRheostat: React.FC<TeamRheostatProps> = ({
  orientation,
  value,
  onPointerDragStart,
  onPointerDragMove,
  onPointerDragEnd,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const lastValueRef = useRef<number>(value);
  const [isDragging, setIsDragging] = useState(false);

  const bloom = getSakuraBloom(value);
  const displayVal = formatSemitoneDisplay(value);

  const calcValue = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el) return lastValueRef.current;
    const rect = el.getBoundingClientRect();
    return orientation === 'vertical'
      ? calcVerticalValue(e.clientY, rect)
      : calcHorizontalValue(e.clientX, rect);
  };

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== null && activePointerRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();

    const nextVal = calcValue(e);
    activePointerRef.current = e.pointerId;
    lastValueRef.current = nextVal;
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    onPointerDragStart(e.pointerId, 'team', nextVal);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    e.preventDefault();
    const nextVal = calcValue(e);
    lastValueRef.current = nextVal;
    onPointerDragMove(e.pointerId, 'team', nextVal);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerRef.current !== e.pointerId) return;
    const finalVal = calcValue(e);
    activePointerRef.current = null;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    onPointerDragEnd(e.pointerId, 'team', finalVal);
  };

  if (orientation === 'horizontal') {
    const leftPct = ((value - SLIDER_MIN) / (SLIDER_MAX - SLIDER_MIN)) * 100;
    const fillLeftPct = value >= 0 ? 50 : leftPct;
    const fillWidthPct = Math.abs(leftPct - 50);

    return (
      <div
        className={`team-horizontal-panel ${isDragging ? 'is-dragging' : ''}`}
        data-slider-id="team"
      >
        <div className="team-h-header">
          <div className="team-h-title-row">
            <span className="team-h-title">全队</span>
            <span className="team-h-sub">全部音轨</span>
          </div>
          <span className="team-h-readout" data-testid="readout-team-h">
            {displayVal}
          </span>
        </div>

        <div
          className="rheostat-track-area horizontal"
          onPointerDown={handleDown}
          onPointerMove={handleMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          role="slider"
          aria-label={`全队全部音轨变阻器，当前 ${displayVal} 半音`}
          aria-orientation="horizontal"
          aria-valuemin={SLIDER_MIN}
          aria-valuemax={SLIDER_MAX}
          aria-valuenow={Number(value.toFixed(2))}
        >
          <div ref={trackRef} className="horizontal-track">
            <div className="horizontal-zero-tick" aria-hidden="true" />
            <div
              className="horizontal-fill"
              style={{
                left: `${fillLeftPct}%`,
                width: `${fillWidthPct}%`,
                backgroundColor: TEAM_COLOR,
              }}
            />
            <div className="sakura-knob-pos horizontal" style={{ left: `${leftPct}%` }}>
              <TeamSakuraKnob bloom={bloom} active={isDragging} size={46} />
            </div>
          </div>
        </div>

        <div className="team-h-scale" aria-hidden="true">
          <span>−12</span>
          <span>0</span>
          <span>+12</span>
        </div>
      </div>
    );
  }

  const topPct = ((SLIDER_MAX - value) / (SLIDER_MAX - SLIDER_MIN)) * 100;
  const fillTopPct = value >= 0 ? topPct : 50;
  const fillHeightPct = Math.abs(topPct - 50);

  return (
    <div
      className={`rheostat-col team-col ${isDragging ? 'is-dragging' : ''}`}
      data-slider-id="team"
    >
      <div className="rheostat-header">
        <div className="member-title-row">
          <MemberSakuraBloom bloom={bloom} color={TEAM_COLOR} size={16} />
          <span className="member-name" style={{ color: TEAM_COLOR }}>
            全队
          </span>
        </div>
        <span className="member-instrument">全部音轨</span>
      </div>

      <div
        className="rheostat-track-area vertical"
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        role="slider"
        aria-label={`全队全部音轨变阻器，当前 ${displayVal} 半音`}
        aria-orientation="vertical"
        aria-valuemin={SLIDER_MIN}
        aria-valuemax={SLIDER_MAX}
        aria-valuenow={Number(value.toFixed(2))}
      >
        <div className="rheostat-scale-left" aria-hidden="true">
          {TICK_VALUES.map((tick) => {
            const pct = ((SLIDER_MAX - tick) / (SLIDER_MAX - SLIDER_MIN)) * 100;
            return (
              <span
                key={tick}
                className={`scale-tick ${tick === 0 ? 'is-zero' : tick === 12 || tick === -12 ? 'is-edge' : ''}`}
                style={{ top: `${pct}%` }}
              />
            );
          })}
        </div>

        <div ref={trackRef} className="vertical-track team-track">
          <div
            className="vertical-fill"
            style={{
              top: `${fillTopPct}%`,
              height: `${fillHeightPct}%`,
              backgroundColor: TEAM_COLOR,
            }}
          />
          <div className="sakura-knob-pos vertical" style={{ top: `${topPct}%` }}>
            <TeamSakuraKnob bloom={bloom} active={isDragging} size={46} />
          </div>
        </div>

        <div className="rheostat-scale-right" aria-hidden="true">
          <span className="scale-num" style={{ top: '0%' }}>
            +12
          </span>
          <span className="scale-num" style={{ top: '50%' }}>
            0
          </span>
          <span className="scale-num" style={{ top: '100%' }}>
            −12
          </span>
        </div>
      </div>

      <div className="rheostat-readout" style={{ color: TEAM_COLOR }} data-testid="readout-team-v">
        {displayVal}
      </div>
    </div>
  );
};
