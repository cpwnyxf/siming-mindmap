import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { atomicWriteFile } from './fileService'
import { getSettings } from './settingsService'

export interface DetectedCloudDrive {
  id: string
  provider: 'icloud' | 'google' | 'onedrive' | 'dropbox'
  label: string
  rootPath: string
  defaultSyncDir: string
}

export interface CloudSyncReport {
  ok: boolean
  targetDir: string
  uploaded: string[]
  downloaded: string[]
  conflicts: Array<{ file: string; conflictCopy: string }>
  skipped: string[]
  errors: Array<{ file: string; error: string }>
  message: string
}

function sha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

export function detectCloudDrives(): DetectedCloudDrive[] {
  const home = os.homedir()
  const found: DetectedCloudDrive[] = []

  // 1. iCloud Drive
  const icloudRoot = path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
  if (fs.existsSync(icloudRoot)) {
    found.push({
      id: 'icloud',
      provider: 'icloud',
      label: 'iCloud Drive',
      rootPath: icloudRoot,
      defaultSyncDir: path.join(icloudRoot, '思明思维导图')
    })
  }

  // 2. macOS CloudStorage (Google Drive, OneDrive, Dropbox)
  const cloudStorage = path.join(home, 'Library', 'CloudStorage')
  if (fs.existsSync(cloudStorage)) {
    try {
      for (const entry of fs.readdirSync(cloudStorage)) {
        const full = path.join(cloudStorage, entry)
        if (!fs.statSync(full).isDirectory()) continue
        if (entry.startsWith('GoogleDrive')) {
          const myDrive = path.join(full, '我的云端硬盘')
          const myDriveEn = path.join(full, 'My Drive')
          const base = fs.existsSync(myDrive) ? myDrive : fs.existsSync(myDriveEn) ? myDriveEn : full
          found.push({
            id: `google:${entry}`,
            provider: 'google',
            label: `Google Drive (${entry.replace(/^GoogleDrive-?/, '') || '默认'})`,
            rootPath: base,
            defaultSyncDir: path.join(base, '思明思维导图')
          })
        } else if (entry.startsWith('OneDrive')) {
          found.push({
            id: `onedrive:${entry}`,
            provider: 'onedrive',
            label: `OneDrive (${entry})`,
            rootPath: full,
            defaultSyncDir: path.join(full, '思明思维导图')
          })
        } else if (entry.startsWith('Dropbox')) {
          found.push({
            id: `dropbox:${entry}`,
            provider: 'dropbox',
            label: 'Dropbox',
            rootPath: full,
            defaultSyncDir: path.join(full, '思明思维导图')
          })
        }
      }
    } catch {
      // ignore permission errors on CloudStorage
    }
  }

  // 3. Legacy ~/Dropbox
  const legacyDropbox = path.join(home, 'Dropbox')
  if (fs.existsSync(legacyDropbox) && !found.some(d => d.provider === 'dropbox')) {
    found.push({
      id: 'dropbox:home',
      provider: 'dropbox',
      label: 'Dropbox',
      rootPath: legacyDropbox,
      defaultSyncDir: path.join(legacyDropbox, '思明思维导图')
    })
  }

  return found
}

export function listSmmInDir(dirPath: string): Array<{ name: string; path: string; size: number; mtime: string }> {
  if (!dirPath || !fs.existsSync(dirPath)) return []
  return fs
    .readdirSync(dirPath)
    .filter(f => f.endsWith('.smm') && !f.startsWith('.'))
    .map(f => {
      const full = path.join(dirPath, f)
      const stat = fs.statSync(full)
      return {
        name: f.replace(/\.smm$/, ''),
        path: full,
        size: stat.size,
        mtime: stat.mtime.toISOString()
      }
    })
    .sort((a, b) => b.mtime.localeCompare(a.mtime))
}

interface FolderManifestEntry {
  localHash: string
  cloudHash: string
  syncedAt: string
}

type FolderManifest = Record<string, FolderManifestEntry>

function readManifest(localDir: string): FolderManifest {
  const p = path.join(localDir, '.siming-cloud-sync-state.json')
  if (!fs.existsSync(p)) return {}
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf-8'))
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

function writeManifest(localDir: string, manifest: FolderManifest): void {
  const p = path.join(localDir, '.siming-cloud-sync-state.json')
  atomicWriteFile(p, JSON.stringify(manifest, null, 2))
}

export function syncCloudFolderNow(): CloudSyncReport {
  const cfg = getSettings().cloudDrive
  const report: CloudSyncReport = {
    ok: false,
    targetDir: cfg.cloudDir || '',
    uploaded: [],
    downloaded: [],
    conflicts: [],
    skipped: [],
    errors: [],
    message: ''
  }

  if (!cfg.enabled) {
    report.message = '云盘同步当前已关闭，请先启用并选择云盘目录。'
    return report
  }
  if (!cfg.localDir || !cfg.cloudDir) {
    report.message = '请先选择本地目录与云盘目录（如 iCloud Drive / Google Drive）。'
    return report
  }
  if (path.resolve(cfg.localDir) === path.resolve(cfg.cloudDir)) {
    report.ok = true
    report.message = '本地目录与云盘目录相同，文件已直接保存在云盘目录中，由系统云盘自动同步。'
    return report
  }

  try {
    fs.mkdirSync(cfg.localDir, { recursive: true })
    fs.mkdirSync(cfg.cloudDir, { recursive: true })

    const localFiles = new Set(
      fs.readdirSync(cfg.localDir).filter(f => f.endsWith('.smm') && !f.startsWith('.'))
    )
    const cloudFiles = new Set(
      fs.readdirSync(cfg.cloudDir).filter(f => f.endsWith('.smm') && !f.startsWith('.'))
    )
    const manifest = readManifest(cfg.localDir)
    const allFiles = Array.from(new Set([...localFiles, ...cloudFiles])).sort()

    for (const fileName of allFiles) {
      const localPath = path.join(cfg.localDir, fileName)
      const cloudPath = path.join(cfg.cloudDir, fileName)
      const hasLocal = localFiles.has(fileName)
      const hasCloud = cloudFiles.has(fileName)
      const prev = manifest[fileName]

      try {
        // Policy: Deletions never propagate across devices
        if (hasLocal && !hasCloud) {
          const buf = fs.readFileSync(localPath)
          const hash = sha256(buf)
          atomicWriteFile(cloudPath, buf)
          manifest[fileName] = { localHash: hash, cloudHash: hash, syncedAt: new Date().toISOString() }
          report.uploaded.push(fileName)
          continue
        }
        if (!hasLocal && hasCloud) {
          const buf = fs.readFileSync(cloudPath)
          const hash = sha256(buf)
          atomicWriteFile(localPath, buf)
          manifest[fileName] = { localHash: hash, cloudHash: hash, syncedAt: new Date().toISOString() }
          report.downloaded.push(fileName)
          continue
        }

        const localBuf = fs.readFileSync(localPath)
        const cloudBuf = fs.readFileSync(cloudPath)
        const localHash = sha256(localBuf)
        const cloudHash = sha256(cloudBuf)

        if (localHash === cloudHash) {
          manifest[fileName] = { localHash, cloudHash, syncedAt: new Date().toISOString() }
          report.skipped.push(fileName)
          continue
        }

        const localChanged = !prev || localHash !== prev.localHash
        const cloudChanged = !prev || cloudHash !== prev.cloudHash

        if (localChanged && !cloudChanged) {
          atomicWriteFile(cloudPath, localBuf)
          manifest[fileName] = { localHash, cloudHash: localHash, syncedAt: new Date().toISOString() }
          report.uploaded.push(fileName)
        } else if (!localChanged && cloudChanged) {
          atomicWriteFile(localPath, cloudBuf)
          manifest[fileName] = { localHash: cloudHash, cloudHash, syncedAt: new Date().toISOString() }
          report.downloaded.push(fileName)
        } else {
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
          const base = fileName.replace(/\.smm$/, '')
          const conflictName = `${base}.conflict-${stamp}.smm`
          atomicWriteFile(path.join(cfg.localDir, conflictName), cloudBuf)
          report.conflicts.push({ file: fileName, conflictCopy: conflictName })
        }
      } catch (err) {
        report.errors.push({
          file: fileName,
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }

    writeManifest(cfg.localDir, manifest)
    report.ok = report.errors.length === 0
    report.message = report.ok
      ? `云盘同步完成：同步到云盘 ${report.uploaded.length}，拉取到本地 ${report.downloaded.length}，冲突双留 ${report.conflicts.length}，一致跳过 ${report.skipped.length}`
      : `云盘同步部分失败（已保留本地改动）：失败 ${report.errors.length} 项`
    return report
  } catch (err) {
    report.message = `云盘同步中止（已保留本地改动）：${err instanceof Error ? err.message : String(err)}`
    return report
  }
}
