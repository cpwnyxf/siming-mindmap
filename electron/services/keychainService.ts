import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

type SecretStore = Record<string, string>

function getSecretsPath(): string {
  return path.join(app.getPath('userData'), 'secrets.enc.json')
}

function readStore(): SecretStore {
  const filePath = getSecretsPath()
  if (!fs.existsSync(filePath)) return {}
  try {
    const raw = fs.readFileSync(filePath, 'utf-8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeStore(store: SecretStore): void {
  const filePath = getSecretsPath()
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { mode: 0o600 })
  fs.renameSync(tmpPath, filePath)
}

export function isKeychainAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

export function setSecret(key: string, plaintext: string): void {
  const store = readStore()
  if (!plaintext) {
    delete store[key]
    writeStore(store)
    return
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('macOS 钥匙串加密当前不可用，拒绝以明文保存凭据')
  }
  const encrypted = safeStorage.encryptString(plaintext)
  store[key] = encrypted.toString('base64')
  writeStore(store)
}

export function getSecret(key: string): string {
  const store = readStore()
  const encoded = store[key]
  if (!encoded) return ''
  if (!safeStorage.isEncryptionAvailable()) {
    return ''
  }
  try {
    return safeStorage.decryptString(Buffer.from(encoded, 'base64'))
  } catch {
    return ''
  }
}

export function hasSecret(key: string): boolean {
  const store = readStore()
  return Boolean(store[key])
}

export function deleteSecret(key: string): void {
  const store = readStore()
  if (key in store) {
    delete store[key]
    writeStore(store)
  }
}
