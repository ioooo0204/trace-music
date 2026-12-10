export type SourceId = "joox" | "kuwo" | "netease" | "kugou" | "bili" | "audius" | "jamendo" | "itunes";

export interface Quality {
  id: string;
  label: string;
  detail?: string;
}

export interface Alt {
  source: SourceId;
  sid: string;
  full: boolean;
  qualities?: Quality[];
}

export interface Track {
  key: string;
  title: string;
  artist: string;
  album?: string;
  cover?: string;
  duration?: number;
  source: SourceId;
  sid: string;
  full: boolean;
  qualities?: Quality[];
  alts?: Alt[];
  popularity?: number;
  score?: number;
  original?: boolean;
  /** 音质一般（B站来源） */
  rough?: boolean;
  /** 该源声明的可播状态，未解析前为 undefined */
  playable?: boolean;
  /** 在音源自身返回结果里的排名（0 起），作为热度信号 */
  srcRank?: number;
  /** 榜单降级标记：官方榜单拿不到，用的是关键词搜索结果 */
  chartFallback?: boolean;
}

export interface ProviderInfo {
  id: SourceId;
  name: string;
  desc: string;
  full: boolean;
  available: boolean;
  rough?: boolean;
  hint?: string;
}

export interface PlaylistInfo {
  id: number;
  name: string;
  count: number;
  covers: string[];
}
