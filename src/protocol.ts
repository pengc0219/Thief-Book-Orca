// Worker 与面板共用的数据契约
export {}

export interface ReaderState {
  ready: boolean
  error: string | null
  title: string
  text: string // 当前页正文（\n 分行）
  page: number // 1-based
  total: number
  auto: boolean // 自动翻页是否开启
  bossHidden: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'reader.get': { input: Record<string, never>; output: ReaderState }
    'reader.next': { input: Record<string, never>; output: ReaderState }
    'reader.prev': { input: Record<string, never>; output: ReaderState }
    'reader.jump': { input: { page: number }; output: ReaderState }
    'reader.boss': { input: Record<string, never>; output: ReaderState }
  }
  interface PluginPanelEvents {
    'reader.changed': ReaderState
  }
}
