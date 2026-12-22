// Thief-Book worker：读 TXT、分页、状态栏、快捷键命令、自动翻页
import type { OrcaWorkerApi } from 'orca/worker'
import type { ReaderState } from './protocol'

let orca: OrcaWorkerApi

interface Book {
  path: string
  title: string
  pages: string[]
}

let book: Book | null = null
let bookError: string | null = null
let settings = { novelPath: '', charsPerPage: 60, autoSeconds: 0 }
let page = 0 // 0-based
let bossHidden = false
let autoElapsed = 0

const STATUS_ID = 'reader'
const PROGRESS_KEY = 'progress'

function normalize(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function decodeBuffer(buf: Buffer): string {
  // 先按 UTF-8 严格解码；失败再用 GBK（中文 txt 常见编码）
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    try {
      return new TextDecoder('gbk').decode(buf)
    } catch {
      return buf.toString('utf8')
    }
  }
}

function paginate(text: string, charsPerPage: number): string[] {
  const pages: string[] = []
  let i = 0
  while (i < text.length) {
    let end = Math.min(i + charsPerPage, text.length)
    // 尽量在句子边界断页
    if (end < text.length) {
      const win = text.slice(i, end)
      const cut = Math.max(win.lastIndexOf('\n'), win.lastIndexOf('。'), win.lastIndexOf('，'), win.lastIndexOf(' '))
      if (cut > charsPerPage * 0.5) end = i + cut + 1
    }
    pages.push(text.slice(i, end))
    i = end
  }
  return pages.length > 0 ? pages : ['']
}

async function loadBook(): Promise<void> {
  if (settings.novelPath === '') {
    book = null
    bookError = '请在 Orca 设置 → Plugins → Thief-Book 里填写小说 TXT 路径'
    return
  }
  if (book && book.path === settings.novelPath) return
  try {
    const { readFile, stat } = await import('node:fs/promises')
    const { basename } = await import('node:path')
    await stat(settings.novelPath) // 明确的 ENOENT 报错
    const buf = await readFile(settings.novelPath)
    const text = normalize(decodeBuffer(buf))
    if (text === '') throw new Error('文件是空的')
    book = { path: settings.novelPath, title: basename(settings.novelPath), pages: paginate(text, settings.charsPerPage) }
    bookError = null
    page = Math.min(await loadProgress(settings.novelPath), book.pages.length - 1)
  } catch (err) {
    book = null
    bookError = `读取失败: ${err instanceof Error ? err.message : String(err)}`
  }
}

async function loadProgress(path: string): Promise<number> {
  const res = await orca.host.call('storage.get', { key: PROGRESS_KEY })
  const map = (res?.value ?? {}) as Record<string, number>
  return typeof map[path] === 'number' ? map[path] : 0
}

async function saveProgress(): Promise<void> {
  if (!book) return
  const res = await orca.host.call('storage.get', { key: PROGRESS_KEY })
  const map = { ...((res?.value ?? {}) as Record<string, number>), [book.path]: page }
  await orca.host.call('storage.set', { key: PROGRESS_KEY, value: map })
}

function currentState(): ReaderState {
  const total = book?.pages.length ?? 0
  return {
    ready: book !== null,
    error: bookError,
    title: book?.title ?? '',
    text: book?.pages[Math.min(page, Math.max(total - 1, 0))] ?? '',
    page: total > 0 ? page + 1 : 0,
    total,
    auto: settings.autoSeconds > 0,
    bossHidden,
  }
}

// 状态栏最多 64 字符（Orca 硬限制）；在句读边界截断，不把一句话切在中间
// 页码放 tooltip，正文独占 64 字符；段落换行折叠成空格
function statusBarSnippet(text: string): string {
  const max = 64
  const line = text.replace(/\s*\n+\s*/g, ' ').trim()
  if (line.length <= max) return line
  const win = line.slice(0, max)
  const cut = Math.max(
    win.lastIndexOf('。'),
    win.lastIndexOf('！'),
    win.lastIndexOf('？'),
    win.lastIndexOf('；'),
    win.lastIndexOf('，'),
    win.lastIndexOf('、'),
    win.lastIndexOf('…'),
    win.lastIndexOf(' ')
  )
  return cut > max * 0.3 ? win.slice(0, cut + 1) : win
}

async function publish(): Promise<void> {
  const state = currentState()
  // 状态栏迷你模式
  const statusText = !state.ready ? '' : statusBarSnippet(state.text).slice(0, 64)
  await orca.host.call('statusBar.update', {
    id: STATUS_ID,
    text: statusText,
    visible: !bossHidden,
    tooltip: state.ready
      ? `${state.title} · 第 ${state.page}/${state.total} 页`
      : (state.error ?? 'Thief-Book'),
  })
  await orca.panels.post('reader.changed', state)
}

async function turn(delta: number): Promise<void> {
  await loadBook()
  if (!book || book.pages.length === 0) {
    await publish()
    return
  }
  const next = page + delta
  if (next < 0 || next >= book.pages.length) {
    await publish()
    return
  }
  page = next
  autoElapsed = 0
  await saveProgress()
  await publish()
}

async function toggleBoss(): Promise<void> {
  bossHidden = !bossHidden
  await publish()
}

async function refreshSettings(): Promise<void> {
  const res = await orca.host.call('settings.get', {})
  const s = res.settings as Record<string, unknown>
  const novelPath = typeof s.novelPath === 'string' ? s.novelPath.trim() : ''
  const charsPerPage =
    typeof s.charsPerPage === 'number' && s.charsPerPage >= 10 ? Math.floor(s.charsPerPage) : 60
  const autoSeconds = typeof s.autoSeconds === 'number' && s.autoSeconds > 0 ? s.autoSeconds : 0
  const pathChanged = novelPath !== settings.novelPath
  const sizeChanged = charsPerPage !== settings.charsPerPage
  settings = { novelPath, charsPerPage, autoSeconds }
  if (sizeChanged && book) {
    // 每页字数变了：重新分页，按比例保住阅读位置
    const ratio = book.pages.length > 1 ? page / (book.pages.length - 1) : 0
    book = { ...book, pages: paginate(book.pages.join(''), charsPerPage) }
    page = Math.round(ratio * (book.pages.length - 1))
    await saveProgress()
  }
  if (pathChanged) await loadBook()
}

function handle(name: string): (input: never) => Promise<ReaderState> {
  const run = async (input: unknown): Promise<ReaderState> => {
    await refreshSettings()
    if (name === 'reader.get') await loadBook()
    else if (name === 'reader.next') await turn(1)
    else if (name === 'reader.prev') await turn(-1)
    else if (name === 'reader.jump') {
      const p = (input as { page: number }).page
      if (book && p >= 1 && p <= book.pages.length) {
        page = p - 1
        autoElapsed = 0
        await saveProgress()
      }
    } else if (name === 'reader.boss') await toggleBoss()
    await publish()
    return currentState()
  }
  return run as (input: never) => Promise<ReaderState>
}

export default async function activate(orcaApi: OrcaWorkerApi): Promise<void> {
  orca = orcaApi
  await refreshSettings()
  await loadBook()
  await publish()

  // 快捷键 / 状态栏点击 走的命令
  orca.commands.register('thiefBook.next', async () => {
    await refreshSettings()
    await turn(1)
  })
  orca.commands.register('thiefBook.prev', async () => {
    await refreshSettings()
    await turn(-1)
  })
  orca.commands.register('thiefBook.boss', async () => {
    await refreshSettings()
    await toggleBoss()
  })

  // 面板请求
  orca.panels.handle('reader.get', handle('reader.get'))
  orca.panels.handle('reader.next', handle('reader.next'))
  orca.panels.handle('reader.prev', handle('reader.prev'))
  orca.panels.handle('reader.jump', handle('reader.jump'))
  orca.panels.handle('reader.boss', handle('reader.boss'))

  // 自动翻页：每秒心跳，按设置间隔推进
  setInterval(async () => {
    try {
      await refreshSettings()
      if (settings.autoSeconds <= 0 || bossHidden || !book) {
        autoElapsed = 0
        return
      }
      autoElapsed += 1
      if (autoElapsed >= settings.autoSeconds) await turn(1)
    } catch (err) {
      orca.log(`tick error: ${err instanceof Error ? err.message : String(err)}`)
    }
  }, 1000)
}

export async function deactivate(): Promise<void> {}
