import { SLIDER_IDS, type SliderId, type SliderValues } from './constants';

export interface GesturePoint {
  /** 相对于本条记录 startAudioTime 的时间（秒，>= 0） */
  t: number;
  value: number;
}

export interface GestureSegment {
  startT: number;
  endT: number;
  points: GesturePoint[];
}

export interface LastActionRecord {
  startAudioTime: number;
  endAudioTime: number;
  duration: number;
  initialValues: SliderValues;
  tracks: Partial<Record<SliderId, GestureSegment[]>>;
}

interface ActivePointerInfo {
  sliderId: SliderId;
  segment: GestureSegment;
}

interface ActiveRecording {
  startAudioTime: number;
  initialValues: SliderValues;
  tracks: Partial<Record<SliderId, GestureSegment[]>>;
  latestEndT: number;
}

function cloneValues(values: SliderValues): SliderValues {
  return {
    tomori: values.tomori,
    soyo: values.soyo,
    taki: values.taki,
    mutsumi: values.mutsumi,
    sakiko: values.sakiko,
    team: values.team,
  };
}

/**
 * 在指定相对时间 relT（秒）对录制记录进行分段线性插值
 * - 某滑块在某段 startT 之前保持之前的值（首段前为 initialValues）
 * - 在段 endT 之后保持该段末值
 */
export function evaluateRecordAt(record: LastActionRecord, relT: number): SliderValues {
  const result = cloneValues(record.initialValues);
  const t = Math.max(0, relT);

  for (const sliderId of SLIDER_IDS) {
    const segments = record.tracks[sliderId];
    if (!segments || segments.length === 0) continue;

    let currentVal = record.initialValues[sliderId];
    for (const seg of segments) {
      if (t < seg.startT) {
        break;
      }
      if (seg.points.length === 0) continue;
      if (t >= seg.endT) {
        currentVal = seg.points[seg.points.length - 1].value;
        continue;
      }
      // 在当前段内部插值
      let prev = seg.points[0];
      if (t <= prev.t) {
        currentVal = prev.value;
        break;
      }
      let matched = false;
      for (let i = 1; i < seg.points.length; i++) {
        const next = seg.points[i];
        if (t <= next.t) {
          const span = next.t - prev.t;
          if (span <= 1e-6) {
            currentVal = next.value;
          } else {
            const ratio = (t - prev.t) / span;
            currentVal = prev.value + (next.value - prev.value) * ratio;
          }
          matched = true;
          break;
        }
        prev = next;
      }
      if (!matched) {
        currentVal = seg.points[seg.points.length - 1].value;
      }
      break;
    }

    result[sliderId] = currentVal;
  }

  return result;
}

export interface PointerDownResult {
  /** 是否在回放期间触发了接管 */
  tookOverReplay: boolean;
}

/**
 * 操作记录、双指合并、回放与中途接管状态机
 * - 电脑鼠标依次拖动：每次按下至松手构成一条记录
 * - 手机双指同时拖动不同滑块：时间重叠即合并（首指按下至末指松开）
 * - 暂停期间拖动仅调整滑块，不覆盖上次有效回放
 * - 回放期间不覆盖记录；回放中拖动任一滑块立即接管并开启新记录
 */
export class GestureRecorder {
  private lastAction: LastActionRecord | null = null;
  private activeRecording: ActiveRecording | null = null;
  private activePointers = new Map<number, ActivePointerInfo>();
  private replayState: { record: LastActionRecord } | null = null;

  getLastAction(): LastActionRecord | null {
    return this.lastAction;
  }

  isReplaying(): boolean {
    return this.replayState !== null;
  }

  isRecording(): boolean {
    return this.activeRecording !== null;
  }

  getActivePointerCount(): number {
    return this.activePointers.size;
  }

  /**
   * 指针按下某滑块
   * @param pointerId 浏览器 PointerEvent.pointerId
   * @param sliderId 被操作滑块
   * @param audioTime 当前五轨播放时间（秒）
   * @param currentValues 按下瞬间六个滑块的完整状态
   * @param isPlaying 当前是否处于播放状态
   */
  pointerDown(
    pointerId: number,
    sliderId: SliderId,
    audioTime: number,
    currentValues: SliderValues,
    isPlaying: boolean,
  ): PointerDownResult {
    let tookOverReplay = false;

    // 回放期间任意真实拖动立即接管：停止旧自动轨迹，按接管瞬间全体状态开始新录制
    if (this.replayState) {
      this.replayState = null;
      tookOverReplay = true;
    }

    // 暂停中不录制新操作，不覆盖上一次有效记录
    if (!isPlaying) {
      return { tookOverReplay };
    }

    const safeAudio = Math.max(0, audioTime);

    if (!this.activeRecording) {
      this.activeRecording = {
        startAudioTime: safeAudio,
        initialValues: cloneValues(currentValues),
        tracks: {},
        latestEndT: 0,
      };
    }

    const relT = Math.max(0, safeAudio - this.activeRecording.startAudioTime);
    const seg: GestureSegment = {
      startT: relT,
      endT: relT,
      points: [{ t: relT, value: currentValues[sliderId] }],
    };

    const list = this.activeRecording.tracks[sliderId] ?? [];
    list.push(seg);
    this.activeRecording.tracks[sliderId] = list;

    this.activePointers.set(pointerId, { sliderId, segment: seg });
    this.activeRecording.latestEndT = Math.max(this.activeRecording.latestEndT, relT);

    return { tookOverReplay };
  }

  /**
   * 指针拖动更新值
   */
  pointerMove(pointerId: number, value: number, audioTime: number): void {
    const info = this.activePointers.get(pointerId);
    const rec = this.activeRecording;
    if (!info || !rec) return;

    const relT = Math.max(info.segment.startT, Math.max(0, audioTime) - rec.startAudioTime);
    const pts = info.segment.points;
    const last = pts[pts.length - 1];

    if (last && Math.abs(relT - last.t) < 0.008) {
      // 同一采样窗口内更新末点，避免冗余数据
      last.value = value;
    } else {
      pts.push({ t: relT, value });
    }

    info.segment.endT = relT;
    rec.latestEndT = Math.max(rec.latestEndT, relT);
  }

  /**
   * 指针松手或取消
   * @returns 若本次松手提交了新的 lastAction，返回该记录
   */
  pointerUp(pointerId: number, finalValue: number, audioTime: number): LastActionRecord | null {
    const info = this.activePointers.get(pointerId);
    const rec = this.activeRecording;
    if (!info || !rec) {
      this.activePointers.delete(pointerId);
      return null;
    }

    const relT = Math.max(info.segment.startT, Math.max(0, audioTime) - rec.startAudioTime);
    const pts = info.segment.points;
    const last = pts[pts.length - 1];
    if (last && Math.abs(relT - last.t) < 0.004) {
      last.value = finalValue;
    } else {
      pts.push({ t: relT, value: finalValue });
    }
    info.segment.endT = relT;
    rec.latestEndT = Math.max(rec.latestEndT, relT);

    this.activePointers.delete(pointerId);

    // 仍有其他手指按着不同滑块 -> 保持当前合并录制继续
    if (this.activePointers.size > 0) {
      return null;
    }

    const duration = Math.max(0, rec.latestEndT);
    const committed: LastActionRecord = {
      startAudioTime: rec.startAudioTime,
      endAudioTime: rec.startAudioTime + duration,
      duration,
      initialValues: rec.initialValues,
      tracks: rec.tracks,
    };
    this.activeRecording = null;
    this.lastAction = committed;
    return committed;
  }

  /**
   * 开始回放最近一次操作；无历史时返回 null
   */
  startReplay(): { record: LastActionRecord; startAudioTime: number; initialValues: SliderValues } | null {
    if (!this.lastAction) return null;
    // 若当前存在未完成的录制指针，先清理
    this.activePointers.clear();
    this.activeRecording = null;
    this.replayState = { record: this.lastAction };
    return {
      record: this.lastAction,
      startAudioTime: this.lastAction.startAudioTime,
      initialValues: cloneValues(this.lastAction.initialValues),
    };
  }

  /**
   * 取消回放（如手动拖动进度条、点副歌或暂停），保留滑块与 lastAction
   */
  cancelReplay(): void {
    this.replayState = null;
  }

  /**
   * 暂停时调用：结束可能尚未松手的录制并中止回放，不覆盖有效历史
   */
  abortForPause(): void {
    this.replayState = null;
    this.activePointers.clear();
    this.activeRecording = null;
  }

  /**
   * 在播放帧循环中推进回放
   * @returns 当前帧应应用的滑块值，及回放是否刚自然结束
   */
  stepReplay(audioTime: number): { values: SliderValues; finished: boolean } | null {
    if (!this.replayState) return null;
    const rec = this.replayState.record;
    const relT = audioTime - rec.startAudioTime;

    if (relT >= rec.duration) {
      const endValues = evaluateRecordAt(rec, rec.duration);
      this.replayState = null;
      return { values: endValues, finished: true };
    }

    return {
      values: evaluateRecordAt(rec, Math.max(0, relT)),
      finished: false,
    };
  }
}
