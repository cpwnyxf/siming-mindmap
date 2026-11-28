import { session } from 'electron'

export interface BlockedRequestRecord {
  url: string
  resourceType: string
  timestamp: string
}

export interface NetworkAuditSnapshot {
  zeroOutboundEnforced: boolean
  blockedCount: number
  recentBlocked: BlockedRequestRecord[]
  mainProcessAllowedCalls: Array<{
    feature: 'ai' | 'webdav'
    host: string
    timestamp: string
  }>
}

const recentBlocked: BlockedRequestRecord[] = []
const mainProcessAllowedCalls: Array<{
  feature: 'ai' | 'webdav'
  host: string
  timestamp: string
}> = []
let blockedCount = 0

export function installRendererNetworkGuard(): void {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url || ''
    // Allow strictly local / inline schemes inside the renderer
    if (
      url.startsWith('file://') ||
      url.startsWith('data:') ||
      url.startsWith('blob:') ||
      url.startsWith('devtools://')
    ) {
      callback({ cancel: false })
      return
    }
    // Block ALL external network requests from the renderer process
    blockedCount += 1
    recentBlocked.unshift({
      url,
      resourceType: details.resourceType,
      timestamp: new Date().toISOString()
    })
    if (recentBlocked.length > 50) {
      recentBlocked.length = 50
    }
    callback({ cancel: true })
  })
}

export function recordAuthorizedMainCall(feature: 'ai' | 'webdav', targetUrl: string): void {
  let host = targetUrl
  try {
    host = new URL(targetUrl).host
  } catch {
    // keep raw string
  }
  mainProcessAllowedCalls.unshift({
    feature,
    host,
    timestamp: new Date().toISOString()
  })
  if (mainProcessAllowedCalls.length > 50) {
    mainProcessAllowedCalls.length = 50
  }
}

export function getNetworkAuditSnapshot(): NetworkAuditSnapshot {
  return {
    zeroOutboundEnforced: true,
    blockedCount,
    recentBlocked: [...recentBlocked],
    mainProcessAllowedCalls: [...mainProcessAllowedCalls]
  }
}
