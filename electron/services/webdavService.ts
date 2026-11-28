import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { atomicWriteFile } from './fileService'
import { recordAuthorizedMainCall } from './securityGuard'
import { getSettings, getWebDavPassword } from './settingsService'

export interface WebDavTestResult {
  ok: boolean
  message: string
}

export interface WebDavSyncReport {
  ok: boolean
  uploaded: string[]
  downloaded: string[]
  conflicts: Array<{ file: string; conflictCopy: string }>
  skipped: string[]
  errors: Array<{ file: string; error: string }>
  message: string
}

interface SyncFileState {
  localHash: string
  remoteHash: string
  syncedAt: string
}

type SyncManifest = Record<string, SyncFileState>

function sha256(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function buildAuthHeader(username: string, password: string): string {
  return 'Basic ' + Buffer.from(`${username}:${password}`, 'utf-8').toString('base64')
}

function joinRemoteUrl(baseUrl: string, remoteDir: string, fileName = ''): string {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const cleanDir = ('/' + (remoteDir || '')).replace(/\/+/g, '/').replace(/\/$/, '')
  const encodedDir = cleanDir
    .split('/')
    .map(seg => (seg ? encodeURIComponent(seg) : ''))
    .join('/')
  if (!fileName) return `${cleanBase}${encodedDir}/`
  return `${cleanBase}${encodedDir}/${encodeURIComponent(fileName)}`
}

function isSafeSmmFileName(name: string): boolean {
  if (!name || !name.endsWith('.smm') || name.startsWith('.')) return false
  if (name.includes('/') || name.includes('\\') || name.includes('..') || name.includes('\0')) return false
  return true
}

function resolveSafeLocalFile(localDir: string, fileName: string): string {
  if (!isSafeSmmFileName(fileName)) {
    throw new Error(`非法文件名已拦截：${fileName}`)
  }
  const baseDir = path.resolve(localDir)
  const resolved = path.resolve(baseDir, fileName)
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error(`路径越界已拦截：${fileName}`)
  }
  return resolved
}

function assertSafeWebDavUrl(rawUrl: string): void {
  const parsed = new URL(rawUrl)
  const isLocal =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '::1' ||
    parsed.hostname === '[::1]'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('远程 WebDAV 地址必须使用 HTTPS（仅本机 localhost 允许 HTTP）')
  }
}

function parsePropfindSmmFiles(xmlText: string): string[] {
  const files = new Set<string>()
  const hrefRegex = /<(?:[a-zA-Z0-9_-]+:)?href[^>]*>([^<]+)<\/(?:[a-zA-Z0-9_-]+:)?href>/gi
  let match: RegExpExecArray | null
  while ((match = hrefRegex.exec(xmlText)) !== null) {
    const rawHref = match[1].trim()
    const cleanHref = rawHref.split('?')[0].replace(/\/+$/, '')
    const base = cleanHref.split('/').pop() || ''
    try {
      const decoded = decodeURIComponent(base)
      if (isSafeSmmFileName(decoded)) {
        files.add(decoded)
      }
    } catch {
      if (isSafeSmmFileName(base)) {
        files.add(base)
      }
    }
  }
  return Array.from(files).sort()
}

function readManifest(localDir: string): SyncManifest {
  const p = path.join(localDir, '.siming-sync-state.json')
  if (!fs.existsSync(p)) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeManifest(localDir: string, manifest: SyncManifest): void {
  const p = path.join(localDir, '.siming-sync-state.json')
  atomicWriteFile(p, JSON.stringify(manifest, null, 2))
}

async function ensureRemoteDir(
  dirUrl: string,
  authHeader: string
): Promise<{ ok: boolean; error?: string }> {
  recordAuthorizedMainCall('webdav', dirUrl)
  const checkResp = await fetch(dirUrl, {
    method: 'PROPFIND',
    headers: {
      Authorization: authHeader,
      Depth: '0'
    }
  })
  if (checkResp.status === 207 || checkResp.ok) {
    return { ok: true }
  }
  if (checkResp.status === 404) {
    const mkResp = await fetch(dirUrl, {
      method: 'MKCOL',
      headers: { Authorization: authHeader }
    })
    if (mkResp.status === 201 || mkResp.status === 405 || mkResp.ok) {
      return { ok: true }
    }
    return { ok: false, error: `创建远端目录失败（HTTP ${mkResp.status}）` }
  }
  return { ok: false, error: `访问远端目录失败（HTTP ${checkResp.status}）` }
}

export async function testWebDavConnection(): Promise<WebDavTestResult> {
  const cfg = getSettings().webdav
  if (!cfg.url) return { ok: false, message: '请先填写 WebDAV 服务地址' }
  try {
    assertSafeWebDavUrl(cfg.url)
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
  const password = getWebDavPassword()
  const auth = buildAuthHeader(cfg.username, password)
  const dirUrl = joinRemoteUrl(cfg.url, cfg.remoteDir)
  try {
    const res = await ensureRemoteDir(dirUrl, auth)
    if (!res.ok) return { ok: false, message: res.error || '连接失败' }
    return { ok: true, message: 'WebDAV 连接与目录检查通过' }
  } catch (err) {
    return {
      ok: false,
      message: `连接失败：${err instanceof Error ? err.message : String(err)}`
    }
  }
}

export async function syncWebDavNow(): Promise<WebDavSyncReport> {
  const cfg = getSettings().webdav
  const report: WebDavSyncReport = {
    ok: false,
    uploaded: [],
    downloaded: [],
    conflicts: [],
    skipped: [],
    errors: [],
    message: ''
  }

  if (!cfg.enabled) {
    report.message = 'WebDAV 同步当前已关闭，请先启用并保存配置。'
    return report
  }
  if (!cfg.url || !cfg.localDir) {
    report.message = '请先完整填写 WebDAV 地址与本地同步目录。'
    return report
  }
  if (!fs.existsSync(cfg.localDir)) {
    report.message = `本地同步目录不存在：${cfg.localDir}`
    return report
  }
  try {
    assertSafeWebDavUrl(cfg.url)
  } catch (err) {
    report.message = err instanceof Error ? err.message : String(err)
    return report
  }

  const password = getWebDavPassword()
  const auth = buildAuthHeader(cfg.username, password)
  const dirUrl = joinRemoteUrl(cfg.url, cfg.remoteDir)

  try {
    const dirCheck = await ensureRemoteDir(dirUrl, auth)
    if (!dirCheck.ok) {
      report.message = dirCheck.error || '远端目录不可用'
      return report
    }

    // List remote .smm files
    recordAuthorizedMainCall('webdav', dirUrl)
    const listResp = await fetch(dirUrl, {
      method: 'PROPFIND',
      headers: {
        Authorization: auth,
        Depth: '1'
      }
    })
    if (listResp.status !== 207 && !listResp.ok) {
      report.message = `读取远端目录列表失败（HTTP ${listResp.status}）`
      return report
    }
    const xml = await listResp.text()
    const remoteFiles = new Set(parsePropfindSmmFiles(xml))

    // List local .smm files
    const localFiles = new Set(
      fs
        .readdirSync(cfg.localDir)
        .filter(f => f.endsWith('.smm') && !f.startsWith('.'))
    )

    const manifest = readManifest(cfg.localDir)
    const allFiles = Array.from(new Set([...localFiles, ...remoteFiles])).sort()

    for (const fileName of allFiles) {
      let localPath: string
      try {
        localPath = resolveSafeLocalFile(cfg.localDir, fileName)
      } catch (pathErr) {
        report.errors.push({
          file: fileName,
          error: pathErr instanceof Error ? pathErr.message : String(pathErr)
        })
        continue
      }
      const remoteUrl = joinRemoteUrl(cfg.url, cfg.remoteDir, fileName)
      const hasLocal = localFiles.has(fileName)
      const hasRemote = remoteFiles.has(fileName)
      const prev = manifest[fileName]

      try {
        // Policy: Deletions NEVER propagate across devices.
        if (hasLocal && !hasRemote) {
          const buf = fs.readFileSync(localPath)
          const hash = sha256(buf)
          recordAuthorizedMainCall('webdav', remoteUrl)
          const putResp = await fetch(remoteUrl, {
            method: 'PUT',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json; charset=utf-8'
            },
            body: buf
          })
          if (!putResp.ok) throw new Error(`上传失败（HTTP ${putResp.status}）`)
          manifest[fileName] = { localHash: hash, remoteHash: hash, syncedAt: new Date().toISOString() }
          report.uploaded.push(fileName)
          continue
        }

        if (!hasLocal && hasRemote) {
          recordAuthorizedMainCall('webdav', remoteUrl)
          const getResp = await fetch(remoteUrl, {
            method: 'GET',
            headers: { Authorization: auth }
          })
          if (!getResp.ok) throw new Error(`下载失败（HTTP ${getResp.status}）`)
          const buf = Buffer.from(await getResp.arrayBuffer())
          const hash = sha256(buf)
          atomicWriteFile(localPath, buf)
          manifest[fileName] = { localHash: hash, remoteHash: hash, syncedAt: new Date().toISOString() }
          report.downloaded.push(fileName)
          continue
        }

        // Both exist: fetch remote content to compare hashes cleanly
        const localBuf = fs.readFileSync(localPath)
        const localHash = sha256(localBuf)
        recordAuthorizedMainCall('webdav', remoteUrl)
        const getResp = await fetch(remoteUrl, {
          method: 'GET',
          headers: { Authorization: auth }
        })
        if (!getResp.ok) throw new Error(`拉取远端文件失败（HTTP ${getResp.status}）`)
        const remoteBuf = Buffer.from(await getResp.arrayBuffer())
        const remoteHash = sha256(remoteBuf)

        if (localHash === remoteHash) {
          manifest[fileName] = { localHash, remoteHash, syncedAt: new Date().toISOString() }
          report.skipped.push(fileName)
          continue
        }

        const localChanged = !prev || localHash !== prev.localHash
        const remoteChanged = !prev || remoteHash !== prev.remoteHash

        if (localChanged && !remoteChanged) {
          recordAuthorizedMainCall('webdav', remoteUrl)
          const putResp = await fetch(remoteUrl, {
            method: 'PUT',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json; charset=utf-8'
            },
            body: localBuf
          })
          if (!putResp.ok) throw new Error(`上传更新失败（HTTP ${putResp.status}）`)
          manifest[fileName] = {
            localHash,
            remoteHash: localHash,
            syncedAt: new Date().toISOString()
          }
          report.uploaded.push(fileName)
        } else if (!localChanged && remoteChanged) {
          atomicWriteFile(localPath, remoteBuf)
          manifest[fileName] = {
            localHash: remoteHash,
            remoteHash,
            syncedAt: new Date().toISOString()
          }
          report.downloaded.push(fileName)
        } else {
          // Both sides modified: keep local untouched, save remote as conflict copy
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
          const base = fileName.replace(/\.smm$/, '')
          const conflictName = `${base}.conflict-${stamp}.smm`
          atomicWriteFile(path.join(cfg.localDir, conflictName), remoteBuf)
          report.conflicts.push({ file: fileName, conflictCopy: conflictName })
        }
      } catch (fileErr) {
        report.errors.push({
          file: fileName,
          error: fileErr instanceof Error ? fileErr.message : String(fileErr)
        })
      }
    }

    writeManifest(cfg.localDir, manifest)
    report.ok = report.errors.length === 0
    report.message = report.ok
      ? `同步完成：上传 ${report.uploaded.length}，下载 ${report.downloaded.length}，冲突双留 ${report.conflicts.length}，一致跳过 ${report.skipped.length}`
      : `同步部分失败（已保留本地改动）：失败 ${report.errors.length} 项`
    return report
  } catch (err) {
    report.message = `同步中止（已保留本地改动）：${err instanceof Error ? err.message : String(err)}`
    return report
  }
}
