import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { atomicWriteFile } from './fileService'
import { getSecret, hasSecret, setSecret } from './keychainService'

const CODEX_MODEL = 'gpt-6.2-sol'

export interface AiSettings {
  enabled: boolean
  provider: 'apiKey' | 'codex'
  baseUrl: string
  model: string
  codexModel: string
  hasApiKey: boolean
}

export interface CloudDriveSettings {
  enabled: boolean
  provider: string
  localDir: string
  cloudDir: string
}

export interface WebDavSettings {
  enabled: boolean
  url: string
  username: string
  localDir: string
  remoteDir: string
  hasPassword: boolean
}

export interface AppSettings {
  ai: AiSettings
  cloudDrive: CloudDriveSettings
  webdav: WebDavSettings
  autoSaveIntervalSec: number
  language: string
  darkMode: boolean
}

interface StoredSettings {
  ai: Pick<AiSettings, 'enabled' | 'provider' | 'baseUrl' | 'model'>
  cloudDrive: CloudDriveSettings
  webdav: {
    enabled: boolean
    url: string
    username: string
    localDir: string
    remoteDir: string
  }
  autoSaveIntervalSec: number
  language: string
  darkMode: boolean
}

const DEFAULT_STORED: StoredSettings = {
  ai: {
    enabled: false,
    provider: 'apiKey',
    baseUrl: '',
    model: ''
  },
  cloudDrive: {
    enabled: false,
    provider: 'icloud',
    localDir: '',
    cloudDir: ''
  },
  webdav: {
    enabled: false,
    url: '',
    username: '',
    localDir: '',
    remoteDir: '/SimingMindMap'
  },
  autoSaveIntervalSec: 30,
  language: 'zh',
  darkMode: false
}

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json')
}

function readStored(): StoredSettings {
  const filePath = getSettingsPath()
  if (!fs.existsSync(filePath)) return structuredClone(DEFAULT_STORED)
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
    return {
      ai: { ...DEFAULT_STORED.ai, ...(parsed.ai || {}) },
      cloudDrive: { ...DEFAULT_STORED.cloudDrive, ...(parsed.cloudDrive || {}) },
      webdav: { ...DEFAULT_STORED.webdav, ...(parsed.webdav || {}) },
      autoSaveIntervalSec:
        typeof parsed.autoSaveIntervalSec === 'number'
          ? parsed.autoSaveIntervalSec
          : DEFAULT_STORED.autoSaveIntervalSec,
      language: typeof parsed.language === 'string' ? parsed.language : 'zh',
      darkMode: Boolean(parsed.darkMode)
    }
  } catch {
    return structuredClone(DEFAULT_STORED)
  }
}

export function getSettings(): AppSettings {
  const s = readStored()
  return {
    ai: {
      ...s.ai,
      provider: s.ai.provider === 'codex' ? 'codex' : 'apiKey',
      codexModel: CODEX_MODEL,
      hasApiKey: hasSecret('ai.apiKey')
    },
    cloudDrive: { ...s.cloudDrive },
    webdav: {
      ...s.webdav,
      hasPassword: hasSecret('webdav.password')
    },
    autoSaveIntervalSec: s.autoSaveIntervalSec,
    language: s.language,
    darkMode: s.darkMode
  }
}

export function updateSettings(patch: {
  ai?: Partial<StoredSettings['ai']> & { apiKey?: string }
  cloudDrive?: Partial<CloudDriveSettings>
  webdav?: Partial<StoredSettings['webdav']> & { password?: string }
  autoSaveIntervalSec?: number
  language?: string
  darkMode?: boolean
}): AppSettings {
  const current = readStored()
  if (patch.ai) {
    if (typeof patch.ai.apiKey === 'string') {
      setSecret('ai.apiKey', patch.ai.apiKey.trim())
    }
    if (typeof patch.ai.enabled === 'boolean') current.ai.enabled = patch.ai.enabled
    if (patch.ai.provider === 'codex' || patch.ai.provider === 'apiKey') {
      current.ai.provider = patch.ai.provider
    }
    if (typeof patch.ai.baseUrl === 'string') current.ai.baseUrl = patch.ai.baseUrl.trim()
    if (typeof patch.ai.model === 'string') current.ai.model = patch.ai.model.trim()
  }
  if (patch.cloudDrive) {
    if (typeof patch.cloudDrive.enabled === 'boolean') current.cloudDrive.enabled = patch.cloudDrive.enabled
    if (typeof patch.cloudDrive.provider === 'string') current.cloudDrive.provider = patch.cloudDrive.provider.trim()
    if (typeof patch.cloudDrive.localDir === 'string') current.cloudDrive.localDir = patch.cloudDrive.localDir.trim()
    if (typeof patch.cloudDrive.cloudDir === 'string') current.cloudDrive.cloudDir = patch.cloudDrive.cloudDir.trim()
  }
  if (patch.webdav) {
    if (typeof patch.webdav.password === 'string') {
      setSecret('webdav.password', patch.webdav.password)
    }
    if (typeof patch.webdav.enabled === 'boolean') current.webdav.enabled = patch.webdav.enabled
    if (typeof patch.webdav.url === 'string') current.webdav.url = patch.webdav.url.trim()
    if (typeof patch.webdav.username === 'string') current.webdav.username = patch.webdav.username.trim()
    if (typeof patch.webdav.localDir === 'string') current.webdav.localDir = patch.webdav.localDir.trim()
    if (typeof patch.webdav.remoteDir === 'string') current.webdav.remoteDir = patch.webdav.remoteDir.trim()
  }
  if (typeof patch.autoSaveIntervalSec === 'number' && patch.autoSaveIntervalSec >= 5) {
    current.autoSaveIntervalSec = patch.autoSaveIntervalSec
  }
  if (typeof patch.language === 'string') {
    current.language = patch.language
  }
  if (typeof patch.darkMode === 'boolean') {
    current.darkMode = patch.darkMode
  }
  atomicWriteFile(getSettingsPath(), JSON.stringify(current, null, 2))
  return getSettings()
}

export function getAiApiKey(): string {
  return getSecret('ai.apiKey')
}

export function getWebDavPassword(): string {
  return getSecret('webdav.password')
}
