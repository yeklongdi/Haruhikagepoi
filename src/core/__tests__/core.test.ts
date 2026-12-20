import { describe, expect, it } from 'vitest';
import {
  CHORUS_MARKERS,
  DEFAULT_MV_DURATION,
  MV_SYNC_OFFSET,
  createZeroSliderValues,
} from '../constants';
import {
  audioToMvTime,
  computeEffectiveSemitones,
  formatSemitoneDisplay,
  formatTime,
  getExpressionKey,
  getSakuraBloom,
  semitonesToRatio,
  snapSliderValue,
} from '../pitchMath';
import { GestureRecorder, evaluateRecordAt } from '../gestureRecorder';

describe('pitchMath 变调与阈值规则', () => {
  it('中线吸附 ±0.25 半音，其他位置保持连续不分档', () => {
    expect(snapSliderValue(0)).toBe(0);
    expect(snapSliderValue(0.24)).toBe(0);
    expect(snapSliderValue(-0.25)).toBe(0);
    expect(snapSliderValue(0.26)).toBeCloseTo(0.26, 6);
    expect(snapSliderValue(-0.5)).toBeCloseTo(-0.5, 6);
    expect(snapSliderValue(3.73)).toBeCloseTo(3.73, 6);
    expect(snapSliderValue(15)).toBe(12);
    expect(snapSliderValue(-19)).toBe(-12);
  });

  it('七档表情边界（未取整实数判档）全部准确', () => {
    expect(getExpressionKey(0)).toBe('normal');
    expect(getExpressionKey(0.99)).toBe('normal');
    expect(getExpressionKey(-0.99)).toBe('normal');
    expect(getExpressionKey(1)).toBe('up1');
    expect(getExpressionKey(-1)).toBe('down1');
    expect(getExpressionKey(5.99)).toBe('up1');
    expect(getExpressionKey(-5.99)).toBe('down1');
    expect(getExpressionKey(6)).toBe('up2');
    expect(getExpressionKey(-6)).toBe('down2');
    expect(getExpressionKey(11.99)).toBe('up2');
    expect(getExpressionKey(-11.99)).toBe('down2');
    expect(getExpressionKey(12)).toBe('up3');
    expect(getExpressionKey(-12)).toBe('down3');
    expect(getExpressionKey(24)).toBe('up3');
    expect(getExpressionKey(-24)).toBe('down3');
  });

  it('频率倍率与樱花绽放度公式', () => {
    expect(semitonesToRatio(0)).toBeCloseTo(1, 8);
    expect(semitonesToRatio(12)).toBeCloseTo(2, 8);
    expect(semitonesToRatio(-12)).toBeCloseTo(0.5, 8);
    expect(semitonesToRatio(24)).toBeCloseTo(4, 8);

    expect(getSakuraBloom(0)).toBe(0);
    expect(getSakuraBloom(6)).toBeCloseTo(0.5, 6);
    expect(getSakuraBloom(-6)).toBeCloseTo(0.5, 6);
    expect(getSakuraBloom(12)).toBe(1);
    expect(getSakuraBloom(-12)).toBe(1);
  });

  it('关键抵消例：全队 +12、高松灯 -12、其余 0（含正负反转）', () => {
    const pos = createZeroSliderValues();
    pos.team = 12;
    pos.tomori = -12;
    const effPos = computeEffectiveSemitones(pos);
    expect(effPos.tomori).toBe(0);
    expect(getExpressionKey(effPos.tomori)).toBe('normal');
    expect(getSakuraBloom(pos.tomori)).toBe(1);

    for (const other of ['soyo', 'taki', 'mutsumi', 'sakiko'] as const) {
      expect(effPos[other]).toBe(12);
      expect(getExpressionKey(effPos[other])).toBe('up3');
      expect(getSakuraBloom(pos[other])).toBe(0);
    }

    const neg = createZeroSliderValues();
    neg.team = -12;
    neg.tomori = 12;
    const effNeg = computeEffectiveSemitones(neg);
    expect(effNeg.tomori).toBe(0);
    expect(getExpressionKey(effNeg.tomori)).toBe('normal');
    expect(getSakuraBloom(neg.tomori)).toBe(1);
    for (const other of ['soyo', 'taki', 'mutsumi', 'sakiko'] as const) {
      expect(effNeg[other]).toBe(-12);
      expect(getExpressionKey(effNeg[other])).toBe('down3');
      expect(getSakuraBloom(neg[other])).toBe(0);
    }
  });

  it('MV 时间同步映射只应用一次偏移，且结尾定格末帧', () => {
    expect(audioToMvTime(0, DEFAULT_MV_DURATION)).toEqual({
      time: MV_SYNC_OFFSET,
      holdLastFrame: false,
    });
    expect(audioToMvTime(CHORUS_MARKERS[0].audioTime, DEFAULT_MV_DURATION).time).toBeCloseTo(
      82.4349,
      4,
    );
    expect(audioToMvTime(CHORUS_MARKERS[1].audioTime, DEFAULT_MV_DURATION).time).toBeCloseTo(
      212.9349,
      4,
    );
    const tail = audioToMvTime(257.0, DEFAULT_MV_DURATION);
    expect(tail.holdLastFrame).toBe(true);
    expect(tail.time).toBeCloseTo(DEFAULT_MV_DURATION - 0.04, 3);
  });

  it('格式化时间与阈值附近半音显示', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(81.45)).toBe('01:21');
    expect(formatTime(257.51)).toBe('04:17');
    expect(formatSemitoneDisplay(0)).toBe('0');
    expect(formatSemitoneDisplay(6)).toBe('+6');
    expect(formatSemitoneDisplay(-3)).toBe('-3');
    expect(formatSemitoneDisplay(0.99)).toBe('+0.99');
    expect(formatSemitoneDisplay(-5.99)).toBe('-5.99');
    expect(formatSemitoneDisplay(11.99)).toBe('+11.99');
  });
});

describe('GestureRecorder 操作记录、双指合并与接管', () => {
  it('无历史时禁止误触空回放', () => {
    const rec = new GestureRecorder();
    expect(rec.startReplay()).toBeNull();
    expect(rec.isReplaying()).toBe(false);
  });

  it('用例 06：01:20-01:25 拖动，01:35 点上一步回放 5 秒并在末值结束', () => {
    const rec = new GestureRecorder();
    const init = createZeroSliderValues();
    init.team = 2;

    rec.pointerDown(1, 'tomori', 80, init, true);
    rec.pointerMove(1, 5, 82.5);
    const committed = rec.pointerUp(1, 10, 85);

    expect(committed).not.toBeNull();
    expect(committed!.startAudioTime).toBe(80);
    expect(committed!.endAudioTime).toBe(85);
    expect(committed!.duration).toBe(5);

    const started = rec.startReplay();
    expect(started).not.toBeNull();
    expect(started!.startAudioTime).toBe(80);
    expect(started!.initialValues.tomori).toBe(0);
    expect(started!.initialValues.team).toBe(2);

    const mid = rec.stepReplay(82.5);
    expect(mid?.finished).toBe(false);
    expect(mid?.values.tomori).toBeCloseTo(5, 3);
    expect(mid?.values.team).toBe(2);

    const end = rec.stepReplay(85.1);
    expect(end?.finished).toBe(true);
    expect(end?.values.tomori).toBe(10);
    expect(end?.values.team).toBe(2);
    expect(rec.isReplaying()).toBe(false);
    // 回放不覆盖记录
    expect(rec.getLastAction()).toBe(committed);
  });

  it('用例 07：双指重叠（主唱 01:20-01:23 + 全队 01:22-01:25）合并为一条 5 秒记录', () => {
    const rec = new GestureRecorder();
    const base = createZeroSliderValues();

    rec.pointerDown(101, 'tomori', 80, base, true);
    rec.pointerMove(101, 4, 81);
    rec.pointerMove(101, 8, 82);

    // 01:22 第二指开始拖全队
    const at82 = { ...base, tomori: 8 };
    rec.pointerDown(102, 'team', 82, at82, true);
    rec.pointerMove(101, 12, 83);
    // 先松开主唱，不应提交记录
    expect(rec.pointerUp(101, 12, 83)).toBeNull();
    expect(rec.isRecording()).toBe(true);

    rec.pointerMove(102, -6, 84);
    const merged = rec.pointerUp(102, -12, 85);

    expect(merged).not.toBeNull();
    expect(merged!.startAudioTime).toBe(80);
    expect(merged!.duration).toBe(5);

    // 校验每一时刻：第二指延后 2 秒启动，主唱 01:23 起停在 12
    expect(evaluateRecordAt(merged!, 0)).toMatchObject({ tomori: 0, team: 0 });
    expect(evaluateRecordAt(merged!, 1)).toMatchObject({ tomori: 4, team: 0 });
    expect(evaluateRecordAt(merged!, 2)).toMatchObject({ tomori: 8, team: 0 });
    expect(evaluateRecordAt(merged!, 2.5).tomori).toBeCloseTo(10, 3);
    expect(evaluateRecordAt(merged!, 2.5).team).toBeCloseTo(-1.5, 3);
    expect(evaluateRecordAt(merged!, 3)).toMatchObject({ tomori: 12, team: -3 });
    expect(evaluateRecordAt(merged!, 4)).toMatchObject({ tomori: 12, team: -6 });
    expect(evaluateRecordAt(merged!, 5)).toMatchObject({ tomori: 12, team: -12 });
  });

  it('用例 08：回放至 01:22 接管另一轨至 01:24 松手，只回放新录 2 秒', () => {
    const rec = new GestureRecorder();
    const init = createZeroSliderValues();

    rec.pointerDown(1, 'tomori', 80, init, true);
    rec.pointerUp(1, 10, 85);

    rec.startReplay();
    const frame = rec.stepReplay(82)!;
    expect(frame.finished).toBe(false);
    expect(frame.values.tomori).toBeCloseTo(4, 3);

    // 01:22 接管改拖若叶睦
    const res = rec.pointerDown(2, 'mutsumi', 82, frame.values, true);
    expect(res.tookOverReplay).toBe(true);
    expect(rec.isReplaying()).toBe(false);

    rec.pointerMove(2, -4, 83);
    const replaced = rec.pointerUp(2, -8, 84)!;
    expect(replaced.startAudioTime).toBe(82);
    expect(replaced.endAudioTime).toBe(84);
    expect(replaced.duration).toBe(2);
    expect(replaced.initialValues.tomori).toBeCloseTo(4, 3);
    expect(replaced.initialValues.mutsumi).toBe(0);

    const nextReplay = rec.startReplay()!;
    expect(nextReplay.startAudioTime).toBe(82);
    expect(evaluateRecordAt(nextReplay.record, 2).mutsumi).toBe(-8);
    expect(evaluateRecordAt(nextReplay.record, 2).tomori).toBeCloseTo(4, 3);
  });

  it('暂停时拖动不覆盖上一次有效记录', () => {
    const rec = new GestureRecorder();
    const init = createZeroSliderValues();
    rec.pointerDown(1, 'tomori', 80, init, true);
    const saved = rec.pointerUp(1, 6, 82)!;

    // 暂停中拖动
    rec.pointerDown(2, 'soyo', 90, init, false);
    rec.pointerMove(2, -5, 90);
    expect(rec.pointerUp(2, -5, 90)).toBeNull();
    expect(rec.getLastAction()).toBe(saved);
  });
});
