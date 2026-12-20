export type MemberId = 'tomori' | 'soyo' | 'taki' | 'mutsumi' | 'sakiko';
export type SliderId = MemberId | 'team';

export type ExpressionKey =
  | 'down3'
  | 'down2'
  | 'down1'
  | 'normal'
  | 'up1'
  | 'up2'
  | 'up3';

export type SliderValues = Record<SliderId, number>;

export interface MemberConfig {
  id: MemberId;
  name: string;
  instrument: string;
  stemLabel: string;
  audioUrl: string;
  color: string;
  /** 全队五色樱花滑钮顺时针花瓣角度（0=正上方） */
  petalAngleDeg: number;
  petalPosition: string;
  /** P6 人声采用夸张变声（共振峰随音高变化） */
  isVocal: boolean;
}

export const EXPRESSION_KEYS: readonly ExpressionKey[] = [
  'down3',
  'down2',
  'down1',
  'normal',
  'up1',
  'up2',
  'up3',
] as const;

export const EXPRESSION_LABELS: Record<ExpressionKey, string> = {
  down3: '降三档',
  down2: '降二档',
  down1: '降一档',
  normal: '正常',
  up1: '升一档',
  up2: '升二档',
  up3: '升三档',
};

export function withBase(relativePath: string): string {
  const rawBase =
    typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/';
  const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  return `${normalizedBase}${relativePath.replace(/^\/+/, '')}`;
}

/** 严格按正式开发计划第 1 节表格从左到右排列 */
export const MEMBERS: readonly MemberConfig[] = [
  {
    id: 'tomori',
    name: '高松灯',
    instrument: '人声',
    stemLabel: 'P6 人声',
    audioUrl: withBase('media/p6-vocal.m4a'),
    color: '#307899',
    petalAngleDeg: 0,
    petalPosition: '上',
    isVocal: true,
  },
  {
    id: 'soyo',
    name: '长崎爽世',
    instrument: '贝斯',
    stemLabel: 'P7 贝斯',
    audioUrl: withBase('media/p7-bass.m4a'),
    color: '#946423',
    petalAngleDeg: 72,
    petalPosition: '右上',
    isVocal: false,
  },
  {
    id: 'taki',
    name: '椎名立希',
    instrument: '鼓',
    stemLabel: 'P8 鼓',
    audioUrl: withBase('media/p8-drums.m4a'),
    color: '#AE517C',
    petalAngleDeg: 144,
    petalPosition: '右下',
    isVocal: false,
  },
  {
    id: 'mutsumi',
    name: '若叶睦',
    instrument: '吉他',
    stemLabel: 'P9 吉他',
    audioUrl: withBase('media/p9-guitar.m4a'),
    color: '#377C6D',
    petalAngleDeg: 216,
    petalPosition: '左下',
    isVocal: false,
  },
  {
    id: 'sakiko',
    name: '丰川祥子',
    instrument: '键盘',
    stemLabel: 'P10 键盘',
    audioUrl: withBase('media/p10-keyboard.m4a'),
    color: '#57599C',
    petalAngleDeg: 288,
    petalPosition: '左上',
    isVocal: false,
  },
] as const;

export const MEMBER_IDS: readonly MemberId[] = MEMBERS.map((m) => m.id);
export const SLIDER_IDS: readonly SliderId[] = [...MEMBER_IDS, 'team'];

export const TEAM_COLOR = '#C84B70';
export const MV_URL = withBase('media/haruhikage-mv.mp4');
export const MV_POSTER_URL = withBase('media/mv-poster.jpg');
export const TEAM_SAKURA_URL = withBase('assets/team-sakura.svg');
export const SIGNALSMITH_VENDOR_URL = withBase('vendor/SignalsmithStretch.mjs');

/** 音频时长基准（秒），解码完成后会以真实采样时长覆盖 */
export const DEFAULT_AUDIO_DURATION = 257.514333;
/** MV 画面时长基准（秒） */
export const DEFAULT_MV_DURATION = 256.999;

/** MV 时间 = 音频时间 + 0.9849 秒（九处波形比对结果，只应用一次） */
export const MV_SYNC_OFFSET = 0.9849;

/** 滑块范围：-12 ~ +12 半音，叠加范围 -24 ~ +24 半音 */
export const SLIDER_MIN = -12;
export const SLIDER_MAX = 12;
export const EFFECTIVE_MIN = -24;
export const EFFECTIVE_MAX = 24;

/** 中线吸附阈值（半音），仅在 0 附近吸附，其他位置完全连续 */
export const CENTER_SNAP_THRESHOLD = 0.25;

/** 五轨混音主增益（实测 P6-P10 直加峰值 0.0 dB，0.68 对齐五轨合奏 FLAC 响度并留余量） */
export const MASTER_MIX_GAIN = 0.68;

/** 两个副歌跳转入口（已留起唱提前量） */
export interface ChorusMarker {
  id: 'chorus1' | 'chorus2';
  label: string;
  audioTime: number;
}

export const CHORUS_MARKERS: readonly ChorusMarker[] = [
  { id: 'chorus1', label: '副歌 1', audioTime: 81.45 },
  { id: 'chorus2', label: '副歌 2', audioTime: 211.95 },
] as const;

export function createZeroSliderValues(): SliderValues {
  return {
    tomori: 0,
    soyo: 0,
    taki: 0,
    mutsumi: 0,
    sakiko: 0,
    team: 0,
  };
}

export function getAvatarUrl(memberId: MemberId, expression: ExpressionKey): string {
  return withBase(`assets/avatars/${memberId}/${expression}.png`);
}
