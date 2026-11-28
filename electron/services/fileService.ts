import { app, BrowserWindow, dialog, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export interface RecentFileEntry {
  path: string
  name: string
  updatedAt: string
}

export interface ReadSmmResult {
  ok: boolean
  filePath?: string
  name?: string
  data?: Record<string, unknown>
  rawText?: string
  error?: string
  isCorrupt?: boolean
}

export function createDefaultMindMapData(): Record<string, unknown> {
  return {
    root: {
      data: {
        text: '中心主题'
      },
      children: [
        { data: { text: '分支主题 1' }, children: [] },
        { data: { text: '分支主题 2' }, children: [] },
        { data: { text: '分支主题 3' }, children: [] }
      ]
    },
    theme: {
      template: 'classic4',
      config: {}
    },
    layout: 'logicalStructure',
    config: {},
    view: null
  }
}

export function atomicWriteFile(filePath: string, content: string | Buffer): void {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.siming.tmp.${process.pid}.${Date.now()}`
  )
  const fd = fs.openSync(tmpPath, 'w')
  try {
    if (typeof content === 'string') {
      fs.writeFileSync(fd, content, 'utf-8')
    } else {
      fs.writeFileSync(fd, content)
    }
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(tmpPath, filePath)
}

export function readSmmFile(filePath: string): ReadSmmResult {
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: false, filePath, error: '文件不存在' }
  }
  try {
    const rawText = fs.readFileSync(filePath, 'utf-8')
    const parsed = JSON.parse(rawText)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        filePath,
        name: path.basename(filePath, path.extname(filePath)),
        error: '文件内容不是有效的 JSON 对象',
        isCorrupt: true
      }
    }
    // Support both full .smm ({ root, layout, theme, ... }) and root-only ({ data, children })
    if (!('root' in parsed) && !('data' in parsed)) {
      return {
        ok: false,
        filePath,
        name: path.basename(filePath, path.extname(filePath)),
        error: '文件缺少思维导图根节点（root/data）字段',
        isCorrupt: true
      }
    }
    return {
      ok: true,
      filePath,
      name: path.basename(filePath, path.extname(filePath)),
      data: parsed as Record<string, unknown>,
      rawText
    }
  } catch (err) {
    return {
      ok: false,
      filePath,
      name: path.basename(filePath, path.extname(filePath)),
      error: `文件解析失败：${err instanceof Error ? err.message : String(err)}`,
      isCorrupt: true
    }
  }
}

export function saveSmmFile(filePath: string, data: Record<string, unknown>): { ok: boolean; filePath: string; name: string; error?: string } {
  try {
    const exeDir = path.dirname(app.getPath('exe'))
    if (path.resolve(filePath).startsWith(path.resolve(exeDir))) {
      return {
        ok: false,
        filePath,
        name: path.basename(filePath, path.extname(filePath)),
        error: '不允许保存到应用安装目录内'
      }
    }
    const serialized = JSON.stringify(data, null, 2)
    atomicWriteFile(filePath, serialized)
    addRecentFile(filePath)
    return {
      ok: true,
      filePath,
      name: path.basename(filePath, path.extname(filePath))
    }
  } catch (err) {
    return {
      ok: false,
      filePath,
      name: path.basename(filePath, path.extname(filePath)),
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

function getRecentListPath(): string {
  return path.join(app.getPath('userData'), 'recent-files.json')
}

export function getRecentFiles(): RecentFileEntry[] {
  const listPath = getRecentListPath()
  if (!fs.existsSync(listPath)) return []
  try {
    const raw = JSON.parse(fs.readFileSync(listPath, 'utf-8'))
    if (!Array.isArray(raw)) return []
    const valid = raw.filter(
      (item): item is RecentFileEntry =>
        item && typeof item.path === 'string' && fs.existsSync(item.path)
    )
    if (valid.length !== raw.length) {
      atomicWriteFile(listPath, JSON.stringify(valid, null, 2))
    }
    return valid
  } catch {
    return []
  }
}

export function addRecentFile(filePath: string): RecentFileEntry[] {
  const normalized = path.resolve(filePath)
  const list = getRecentFiles().filter(item => item.path !== normalized)
  list.unshift({
    path: normalized,
    name: path.basename(normalized, path.extname(normalized)),
    updatedAt: new Date().toISOString()
  })
  const trimmed = list.slice(0, 30)
  atomicWriteFile(getRecentListPath(), JSON.stringify(trimmed, null, 2))
  return trimmed
}

export function removeRecentFile(filePath: string): RecentFileEntry[] {
  const normalized = path.resolve(filePath)
  const list = getRecentFiles().filter(item => item.path !== normalized)
  atomicWriteFile(getRecentListPath(), JSON.stringify(list, null, 2))
  return list
}

export function clearRecentFiles(): RecentFileEntry[] {
  atomicWriteFile(getRecentListPath(), '[]')
  return []
}

export async function showOpenSmmDialog(win: BrowserWindow | null): Promise<string | null> {
  const res = await dialog.showOpenDialog(win ?? undefined as unknown as BrowserWindow, {
    title: '打开思维导图',
    properties: ['openFile'],
    filters: [
      { name: '思绪/思明思维导图', extensions: ['smm', 'json'] }
    ]
  })
  if (res.canceled || !res.filePaths.length) return null
  return res.filePaths[0]
}

export async function showSaveSmmDialog(
  win: BrowserWindow | null,
  defaultName = '未命名'
): Promise<string | null> {
  const safeName = defaultName.replace(/[/\\:*?"<>|]/g, '_').trim() || '未命名'
  const res = await dialog.showSaveDialog(win ?? undefined as unknown as BrowserWindow, {
    title: '保存思维导图',
    defaultPath: `${safeName}.smm`,
    filters: [{ name: '思绪/思明思维导图', extensions: ['smm'] }]
  })
  if (res.canceled || !res.filePath) return null
  return res.filePath.endsWith('.smm') ? res.filePath : `${res.filePath}.smm`
}

export async function showSelectFolderDialog(win: BrowserWindow | null): Promise<string | null> {
  const res = await dialog.showOpenDialog(win ?? undefined as unknown as BrowserWindow, {
    title: '选择本地同步目录',
    properties: ['openDirectory', 'createDirectory']
  })
  if (res.canceled || !res.filePaths.length) return null
  return res.filePaths[0]
}

export function revealInFinder(filePath: string): boolean {
  if (!filePath || !fs.existsSync(filePath)) return false
  shell.showItemInFolder(filePath)
  return true
}
