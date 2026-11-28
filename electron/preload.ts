import { contextBridge, ipcRenderer } from 'electron'

const simingAPI = {
  // Document lifecycle
  getInitialDocument: () => ipcRenderer.invoke('doc:getInitial'),
  newDocument: () => ipcRenderer.invoke('doc:new'),
  openFileDialog: () => ipcRenderer.invoke('doc:openDialog'),
  openFilePath: (filePath: string) => ipcRenderer.invoke('doc:openPath', filePath),
  saveDocument: (payload: { filePath?: string | null; data: Record<string, unknown>; defaultName?: string }) =>
    ipcRenderer.invoke('doc:save', payload),
  saveAsDocument: (payload: { data: Record<string, unknown>; defaultName?: string }) =>
    ipcRenderer.invoke('doc:saveAs', payload),
  revealInFinder: (filePath: string) => ipcRenderer.invoke('doc:reveal', filePath),
  setWindowDirty: (dirty: boolean, title: string) => ipcRenderer.send('doc:setDirty', { dirty, title }),

  // Recent files
  getRecentFiles: () => ipcRenderer.invoke('recent:list'),
  removeRecentFile: (filePath: string) => ipcRenderer.invoke('recent:remove', filePath),
  clearRecentFiles: () => ipcRenderer.invoke('recent:clear'),

  // History snapshots
  saveHistorySnapshot: (payload: { docKey: string; data: Record<string, unknown>; reason?: string }) =>
    ipcRenderer.invoke('history:save', payload),
  listHistorySnapshots: (docKey: string) => ipcRenderer.invoke('history:list', docKey),
  readHistorySnapshot: (snapshotPath: string) => ipcRenderer.invoke('history:read', snapshotPath),
  deleteHistorySnapshot: (snapshotPath: string) => ipcRenderer.invoke('history:delete', snapshotPath),
  openHistoryDir: (docKey: string) => ipcRenderer.invoke('history:openDir', docKey),

  // Settings & Keychain
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: Record<string, unknown>) => ipcRenderer.invoke('settings:update', patch),
  selectFolderDialog: () => ipcRenderer.invoke('dialog:selectFolder'),

  // AI (default off, preview before apply)
  runAiPreview: (payload: { action: 'generate' | 'expand' | 'organize'; prompt: string; contextText?: string }) =>
    ipcRenderer.invoke('ai:preview', payload),

  // Cloud Drive sync (primary: iCloud / Google Drive / OneDrive / Dropbox)
  detectCloudDrives: () => ipcRenderer.invoke('cloud:detect'),
  listCloudSmmFiles: (dirPath: string) => ipcRenderer.invoke('cloud:list', dirPath),
  syncCloudFolderNow: () => ipcRenderer.invoke('cloud:sync'),

  // WebDAV (optional, default off, manual sync, conflict dual-copy)
  testWebDav: () => ipcRenderer.invoke('webdav:test'),
  syncWebDavNow: () => ipcRenderer.invoke('webdav:sync'),

  // Security & Network Audit
  getNetworkAudit: () => ipcRenderer.invoke('security:audit'),

  // Native Chromium edit actions (works reliably inside Quill / inputs / contenteditable)
  nativeEdit: (action: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll') =>
    ipcRenderer.send('edit:native', action),
  readClipboardText: () => ipcRenderer.invoke('clipboard:readText'),

  // Native menu command listener
  onMenuCommand: (cb: (command: string, arg?: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, command: string, arg?: unknown) => {
      cb(command, arg)
    }
    ipcRenderer.on('menu:command', listener)
    return () => ipcRenderer.removeListener('menu:command', listener)
  }
}

contextBridge.exposeInMainWorld('simingAPI', simingAPI)
