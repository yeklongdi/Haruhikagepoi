import React from 'react';
import { MEMBERS, TEAM_COLOR } from '../core/constants';

/**
 * 成员姓名旁的小樱花，根据个人偏移量绽放（0 收拢成花苞，±12 完全盛开）
 */
export const MemberSakuraBloom: React.FC<{ bloom: number; color?: string; size?: number }> = ({
  bloom,
  color = '#F49BB4',
  size = 18,
}) => {
  const b = Math.max(0, Math.min(1, bloom));
  // 0 时五瓣向心收拢变瘦变小；1 时向外舒展盛开
  const petalSpread = 1.6 + b * 6.4;
  const petalScaleX = 0.55 + b * 0.52;
  const petalScaleY = 0.62 + b * 0.45;
  const rotationDeg = -18 + b * 18;
  const centerR = 2.0 + b * 1.4;
  const angles = [0, 72, 144, 216, 288];

  return (
    <svg
      className="member-sakura-svg"
      width={size}
      height={size}
      viewBox="0 0 36 36"
      aria-hidden="true"
      data-bloom={b.toFixed(2)}
    >
      <g
        transform={`translate(18 18) rotate(${rotationDeg})`}
        style={{ transition: 'transform 90ms linear' }}
      >
        {angles.map((deg) => (
          <g key={deg} transform={`rotate(${deg})`}>
            <path
              d="M0 0 C -4 -4, -6 -10, -2.8 -12.6 C -1.4 -13.6, -0.5 -12.2, 0 -10.8 C 0.5 -12.2, 1.4 -13.6, 2.8 -12.6 C 6 -10, 4 -4, 0 0 Z"
              fill={b > 0.08 ? color : '#E8B8C7'}
              fillOpacity={0.58 + b * 0.42}
              transform={`translate(0 ${-petalSpread * 0.42}) scale(${petalScaleX} ${petalScaleY})`}
            />
          </g>
        ))}
        <circle cx="0" cy="0" r={centerR} fill="#FFFDFB" />
        <circle cx="0" cy="0" r={Math.max(1.2, centerR * 0.62)} fill={b > 0.15 ? '#F2B351' : '#DFC3CF'} />
      </g>
    </svg>
  );
};

/**
 * 全队五色樱花滑钮（同时充当可拖动的滑钮视觉主体）
 * 严格按顺时针：上 高松灯(#307899)、右上 长崎爽世(#946423)、右下 椎名立希(#AE517C)、左下 若叶睦(#377C6D)、左上 丰川祥子(#57599C)
 * 0 点收拢时仍清晰可辨五瓣配色且容易抓取；推向 ±12 时舒展盛开并带有柔光
 */
export const TeamSakuraKnob: React.FC<{ bloom: number; active?: boolean; size?: number }> = ({
  bloom,
  active = false,
  size = 48,
}) => {
  const b = Math.max(0, Math.min(1, bloom));
  // 收拢状态最小保留 0.78 视觉尺寸，确保居中也极易辨认五色花瓣与抓取
  const scale = 0.78 + b * 0.28 + (active ? 0.05 : 0);
  const spread = 1.5 + b * 8.5;
  const petalWidth = 0.74 + b * 0.30;
  const rot = b * 12;

  return (
    <div
      className={`team-sakura-knob ${active ? 'is-active' : ''}`}
      style={{
        width: size,
        height: size,
      }}
      data-bloom={b.toFixed(2)}
    >
      <svg
        viewBox="0 0 200 200"
        width={size}
        height={size}
        aria-hidden="true"
        style={{
          transform: `scale(${scale}) rotate(${rot}deg)`,
          filter:
            b > 0.25 || active
              ? `drop-shadow(0 0 ${4 + b * 7}px rgba(200, 75, 112, ${0.18 + b * 0.28}))`
              : 'drop-shadow(0 2px 4px rgba(74, 52, 64, 0.16))',
          transition: active ? 'filter 80ms linear' : 'transform 100ms ease-out, filter 120ms ease-out',
        }}
      >
        {/* 盛开外环柔光 */}
        <circle
          cx="100"
          cy="100"
          r={68 + b * 24}
          fill={TEAM_COLOR}
          fillOpacity={b * 0.08}
        />
        {MEMBERS.map((member) => (
          <g key={member.id} transform={`rotate(${member.petalAngleDeg} 100 100)`}>
            <g transform={`translate(0 ${-spread}) translate(100 100) scale(${petalWidth} 1) translate(-100 -100)`}>
              <path
                d="M 100 97
                   C 92 78, 69 62, 68 42
                   C 67 24, 79 13, 91 14
                   C 95 14.5, 98.5 18.5, 100 23
                   C 101.5 18.5, 105 14.5, 109 14
                   C 121 13, 133 24, 132 42
                   C 131 62, 108 78, 100 97 Z"
                fill={member.color}
              />
              <line
                x1="100"
                y1="85"
                x2="100"
                y2="54"
                stroke="#FFFDFB"
                strokeWidth="3.2"
                strokeLinecap="round"
                opacity="0.92"
              />
            </g>
          </g>
        ))}
        {/* 白底花心环与暖金花蕊 */}
        <circle cx="100" cy="100" r="19" fill="#FFFDFB" />
        <circle cx="100" cy="100" r="11.5" fill="#F2B351" />
      </svg>
    </div>
  );
};
