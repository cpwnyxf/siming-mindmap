import { app, shell } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { atomicWriteFile } from './fileService'

export interface HistorySnapshotItem {
  id: string
  name: string
  path: string
  size: number
  createdAt: string
  reason: string
}

const MAX_SNAPSHOTS_PER_DOC = 50

function getHistoryRoot(): string {
  return path.join(app.getPath('userData'), 'history')
}

function getDocHistoryDir(docKey: string): string {
  const hash = crypto.createHash('sha256').update(docKey || 'untitled').digest('hex').slice(0, 16)
  return path.join(getHistoryRoot(), hash)
}

function formatStamp(d: Date): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}`
}

export function saveHistorySnapshot(
  docKey: string,
  data: Record<string, unknown>,
  reason = 'auto'
): HistorySnapshotItem {
  const dir = getDocHistoryDir(docKey)
  fs.mkdirSync(dir, { recursive: true })
  const now = new Date()
  const safeReason = reason.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'auto'
  const fileName = `${formatStamp(now)}_${safeReason}.smm`
  const filePath = path.join(dir, fileName)
  const serialized = JSON.stringify(data, null, 2)
  atomicWriteFile(filePath, serialized)

  // Prune older snapshots beyond limit
  const files = fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.smm'))
    .sort()
    .reverse()
  for (const stale of files.slice(MAX_SNAPSHOTS_PER_DOC)) {
    try {
      fs.rmSync(path.join(dir, stale), { force: true })
    } catch {
      // ignore cleanup errors
    }
  }

  const stat = fs.statSync(filePath)
  return {
    id: fileName,
    name: fileName,
    path: filePath,
    size: stat.size,
    createdAt: now.toISOString(),
    reason: safeReason
  }
}

export function listHistorySnapshots(docKey: string): HistorySnapshotItem[] {
  const dir = getDocHistoryDir(docKey)
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter(f => f.endsWith('.smm'))
    .sort()
    .reverse()
    .map(fileName => {
      const fullPath = path.join(dir, fileName)
      const stat = fs.statSync(fullPath)
      const parts = fileName.replace(/\.smm$/, '').split('_')
      const reason = parts[1] || 'auto'
      return {
        id: fileName,
        name: fileName,
        path: fullPath,
        size: stat.size,
        createdAt: stat.mtime.toISOString(),
        reason
      }
    })
}

export function readHistorySnapshot(snapshotPath: string): Record<string, unknown> {
  const resolved = path.resolve(snapshotPath)
  const root = path.resolve(getHistoryRoot())
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error('非法历史快照路径')
  }
  const raw = fs.readFileSync(resolved, 'utf-8')
  return JSON.parse(raw)
}

export function deleteHistorySnapshot(snapshotPath: string): boolean {
  const resolved = path.resolve(snapshotPath)
  const root = path.resolve(getHistoryRoot())
  if (!resolved.startsWith(root + path.sep) || !fs.existsSync(resolved)) return false
  fs.rmSync(resolved, { force: true })
  return true
}

export function openHistoryDir(docKey: string): boolean {
  const dir = getDocHistoryDir(docKey)
  fs.mkdirSync(dir, { recursive: true })
  shell.openPath(dir)
  return true
}
