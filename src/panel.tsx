// Thief-Book 完整阅读面板（components UI）
import {
  atom,
  Badge,
  Box,
  Button,
  EmptyState,
  Heading,
  IconButton,
  Input,
  Progress,
  Row,
  Stack,
  Text,
  host,
  plugin,
  read,
  set,
  type PanelContext
} from 'orca'
import type { ReaderState } from './protocol'

const initial: ReaderState = {
  ready: false,
  error: null,
  title: '',
  text: '',
  page: 0,
  total: 0,
  auto: false,
  bossHidden: false,
}

const state = atom('reader-state', initial, { persist: 'plugin' })
const jumpDraft = atom('jump-draft', '')
// 面板内直接改设置
const pathDraft = atom('path-draft', '')
const sizeDraft = atom('size-draft', '')
const settingsSaved = atom('settings-saved', false)

/** Runs once before the first render; what it pushes to `subscriptions` ends with the panel. */
export function setup(ctx: PanelContext): void {
  plugin
    .request('reader.get', {})
    .then((s) => set(state, s))
    .catch(() => {})
  void host
    .call('settings.get', {})
    .then((res) => {
      const s = res.settings as Record<string, unknown>
      set(pathDraft, typeof s.novelPath === 'string' ? s.novelPath : '')
      set(sizeDraft, typeof s.charsPerPage === 'number' ? String(s.charsPerPage) : '60')
    })
    .catch(() => {})
  ctx.subscriptions.push(
    plugin.on('reader.changed', (s) => set(state, s))
  )
}

function jumpTo(value: string): void {
  const n = parseInt(value, 10)
  set(jumpDraft, '')
  if (Number.isFinite(n) && n >= 1) {
    void plugin.request('reader.jump', { page: n }).then((s) => set(state, s)).catch(() => {})
  }
}

async function saveSettings(): Promise<void> {
  const path = read(pathDraft).trim()
  const size = parseInt(read(sizeDraft), 10)
  if (path !== '') {
    await host.call('settings.set', { key: 'novelPath', value: path })
  }
  if (Number.isFinite(size) && size >= 10) {
    await host.call('settings.set', { key: 'charsPerPage', value: size })
  }
  set(settingsSaved, true)
  const s = await plugin.request('reader.get', {})
  set(state, s)
}

export default function Panel() {
  const s = read(state)
  const draft = read(jumpDraft)
  const path = read(pathDraft)
  const size = read(sizeDraft)
  const saved = read(settingsSaved)

  if (s.bossHidden) {
    // 老板模式：中性占位，不暴露“正在隐藏”这件事
    return <EmptyState title="暂无内容" icon="book" />
  }

  const percent = s.total > 1 ? (s.page - 1) / (s.total - 1) * 100 : 0

  return (
    <Stack gap="md">
      <Row justify="between">
        <Row gap="xs">
          <Button variant="outline" tooltip="上一页" onPress={() => void plugin.request('reader.prev', {})}>
            ←
          </Button>
          <Button variant="outline" tooltip="下一页" onPress={() => void plugin.request('reader.next', {})}>
            →
          </Button>
        </Row>
        <Row gap="xs">
          {s.auto ? <Badge tone="accent">自动</Badge> : null}
          <Badge tone="neutral">
            {s.page}/{s.total}
          </Badge>
          <IconButton icon="close" label="老板键：隐藏" onPress={() => void plugin.request('reader.boss', {})} />
        </Row>
      </Row>

      {s.error !== null ? (
        <Text tone="danger" size="xs">
          {s.error}
        </Text>
      ) : null}

      <Box
        background="card"
        radius="md"
        padding="md"
        grow
        scroll="y"
        minHeight={200}
        maxHeight={480}
      >
        <Text size="md">{s.text}</Text>
      </Box>

      <Progress label="阅读进度" labelHidden value={percent} />

      <Row justify="between" align="center">
        <Text muted size="xs" truncate>
          {s.title}
        </Text>
        <Row gap="xs" align="center">
          <Input
            label="跳页"
            labelHidden
            placeholder="页码"
            type="text"
            value={draft === '' ? String(s.page) : draft}
            onChange={(v) => set(jumpDraft, v)}
            onSubmit={jumpTo}
          />
          <Button variant="outline" onPress={() => jumpTo(draft)}>
            跳转
          </Button>
        </Row>
      </Row>

      <Heading level={3}>设置</Heading>
      <Stack gap="sm">
        <Input
          label="小说 TXT 路径"
          placeholder="/Users/tal/Books/novel.txt"
          type="text"
          value={path}
          onChange={(v) => {
            set(pathDraft, v)
            set(settingsSaved, false)
          }}
          onSubmit={() => void saveSettings()}
        />
        <Input
          label="每页字数"
          placeholder="60"
          type="text"
          value={size}
          onChange={(v) => {
            set(sizeDraft, v)
            set(settingsSaved, false)
          }}
          onSubmit={() => void saveSettings()}
        />
        <Row justify="between" align="center">
          <Button variant="outline" onPress={() => void saveSettings()}>
            保存设置
          </Button>
          {saved ? <Badge tone="success">已保存</Badge> : null}
        </Row>
      </Stack>

      <Heading level={3}>提示</Heading>
      <Text muted size="xs">
        快捷键：⌘⌥←/→ 翻页 · ⌘⌥H 老板键 · 状态栏点击 = 下一页
      </Text>
    </Stack>
  )
}
