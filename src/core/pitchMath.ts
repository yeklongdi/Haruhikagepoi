import {
  CENTER_SNAP_THRESHOLD,
  EFFECTIVE_MAX,
  EFFECTIVE_MIN,
  MEMBER_IDS,
  MV_SYNC_OFFSET,
  SLIDER_MAX,
  SLIDER_MIN,
  type ExpressionKey,
  type MemberId,
  type SliderValues,
} from './constants';

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(min, value));
}

/**
 * 钳位到 [-12, +12]，且仅在中点 ±0.25 半音内吸附为 0，其他位置完全连续不分档
 */
export function snapSliderValue(raw: number, threshold = CENTER_SNAP_THRESHOLD): number {
  const clamped = clamp(raw, SLIDER_MIN, SLIDER_MAX);
  return Math.abs(clamped) <= threshold ? 0 : clamped;
}

/**
 * 计算成员实际音高偏移 s_i = clamp(p_i + g, -24, 24)
 */
export function computeEffectiveSemitones(values: SliderValues): Record<MemberId, number> {
  const g = clamp(values.team, SLIDER_MIN, SLIDER_MAX);
  const result = {} as Record<MemberId, number>;
  for (const id of MEMBER_IDS) {
    const p = clamp(values[id], SLIDER_MIN, SLIDER_MAX);
    result[id] = clamp(p + g, EFFECTIVE_MIN, EFFECTIVE_MAX);
  }
  return result;
}

/** 半音偏移转目标频率倍率 */
export function semitonesToRatio(semitones: number): number {
  return 2 ** (semitones / 12);
}

/**
 * 七档表情判定（使用未取整的实际偏移 s_i）：
 * |s| < 1        -> normal
 * 1 <= |s| < 6   -> up1 / down1
 * 6 <= |s| < 12  -> up2 / down2
 * 12 <= |s| <=24 -> up3 / down3
 */
export function getExpressionKey(effectiveSemitones: number): ExpressionKey {
  const abs = Math.abs(effectiveSemitones);
  if (abs < 1) return 'normal';
  const dir = effectiveSemitones > 0 ? 'up' : 'down';
  if (abs < 6) return `${dir}1` as ExpressionKey;
  if (abs < 12) return `${dir}2` as ExpressionKey;
  return `${dir}3` as ExpressionKey;
}

/**
 * 樱花绽放度 [0, 1]：0 收拢，任一端 ±12 盛开
 * 成员樱花只传入个人值 p_i；全队樱花只传入全队值 g
 */
export function getSakuraBloom(sliderValue: number): number {
  return clamp(Math.abs(sliderValue) / SLIDER_MAX, 0, 1);
}

/**
 * 统一音频时间 -> MV 画面时间映射（只应用一次 +0.9849 秒）
 * 视频先结束约 1.50 秒时保留最后一可见帧，等待五轨尾音结束
 */
export function audioToMvTime(
  audioTime: number,
  mvDuration: number,
  offset = MV_SYNC_OFFSET,
): { time: number; holdLastFrame: boolean } {
  const safeAudio = Math.max(0, Number.isFinite(audioTime) ? audioTime : 0);
  const target = safeAudio + offset;
  const maxVisibleTime = Math.max(0, mvDuration - 0.04);
  if (mvDuration > 0 && target >= maxVisibleTime) {
    return { time: maxVisibleTime, holdLastFrame: true };
  }
  return { time: Math.max(0, target), holdLastFrame: false };
}

/**
 * 格式化时间 MM:SS
 */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * 格式化半音读数：
 * - 0 显示 "0"
 * - 接近整数（±0.004 内）显示 "+6" / "-3"
 * - 靠近表情阈值边界（如 ±0.99、±5.99、±11.99）保留两位小数防止四舍五入误导
 * - 其他情况保留一位小数
 */
export function formatSemitoneDisplay(value: number): string {
  if (Math.abs(value) < 0.004) return '0';
  const sign = value > 0 ? '+' : '-';
  const abs = Math.abs(value);
  const nearestInt = Math.round(abs);
  if (Math.abs(abs - nearestInt) < 0.004) {
    return `${sign}${nearestInt}`;
  }
  const boundaries = [1, 6, 12];
  for (const b of boundaries) {
    if (abs < b && b - abs <= 0.05) {
      return `${sign}${abs.toFixed(2)}`;
    }
  }
  return `${sign}${abs.toFixed(1)}`;
}
