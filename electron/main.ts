import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu } from 'electron'
import path from 'node:path'
import { runAiPreview, type AiRequestInput } from './services/aiService'
import { detectCloudDrives, listSmmInDir, syncCloudFolderNow } from './services/cloudDriveService'
import {
  addRecentFile,
  clearRecentFiles,
  createDefaultMindMapData,
  getRecentFiles,
  readSmmFile,
  removeRecentFile,
  revealInFinder,
  saveSmmFile,
  showOpenSmmDialog,
  showSaveSmmDialog,
  showSelectFolderDialog
} from './services/fileService'
import {
  deleteHistorySnapshot,
  listHistorySnapshots,
  openHistoryDir,
  readHistorySnapshot,
  saveHistorySnapshot
} from './services/historyService'
import { getNetworkAuditSnapshot, installRendererNetworkGuard } from './services/securityGuard'
import { getSettings, updateSettings } from './services/settingsService'
import { syncWebDavNow, testWebDavConnection } from './services/webdavService'

app.setName('思明')

let mainWindow: BrowserWindow | null = null
let pendingOpenFilePath: string | null = null
let isDocumentDirty = false
const authorizedFilePaths = new Set<string>()

function authorizeFilePath(filePath: string): void {
  if (filePath) authorizedFilePaths.add(path.resolve(filePath))
}

function isAuthorizedFilePath(filePath: string): boolean {
  const resolved = path.resolve(filePath)
  if (authorizedFilePaths.has(resolved)) return true
  if (getRecentFiles().some(r => path.resolve(r.path) === resolved)) {
    authorizedFilePaths.add(resolved)
    return true
  }
  const s = getSettings()
  const dirs = [s.cloudDrive?.localDir, s.cloudDrive?.cloudDir, s.webdav?.localDir].filter(Boolean)
  for (const d of dirs) {
    if (resolved.startsWith(path.resolve(d) + path.sep) && resolved.endsWith('.smm')) {
      return true
    }
  }
  return false
}

function sendMenuCommand(command: string, arg?: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('menu:command', command, arg)
  }
}

function buildAppMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '思明',
      submenu: [
        { role: 'about', label: '关于 思明' },
        { type: 'separator' },
        {
          label: 'AI 与 WebDAV 设置...',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendMenuCommand('openSettings')
        },
        {
          label: '查看零外联安全状态',
          click: () => sendMenuCommand('openSecurityAudit')
        },
        { type: 'separator' },
        { role: 'hide', label: '隐藏 思明' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出 思明' }
      ]
    },
    {
      label: '文件',
      submenu: [
        { label: '新建导图', accelerator: 'CmdOrCtrl+N', click: () => sendMenuCommand('new') },
        { label: '打开 .smm 文件...', accelerator: 'CmdOrCtrl+O', click: () => sendMenuCommand('open') },
        { label: '最近文件', click: () => sendMenuCommand('openRecent') },
        { type: 'separator' },
        { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => sendMenuCommand('save') },
        { label: '另存为...', accelerator: 'CmdOrCtrl+Shift+S', click: () => sendMenuCommand('saveAs') },
        { type: 'separator' },
        { label: '历史版本与恢复', click: () => sendMenuCommand('openHistory') },
        { label: '导入（XMind / Markdown）', click: () => sendMenuCommand('import') },
        { label: '导出（PNG / SVG / PDF / XMind / MD）', click: () => sendMenuCommand('export') },
        { type: 'separator' },
        { role: 'close', label: '关闭窗口' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', accelerator: 'CmdOrCtrl+Z', click: () => sendMenuCommand('edit:undo') },
        { label: '重做', accelerator: 'CmdOrCtrl+Shift+Z', click: () => sendMenuCommand('edit:redo') },
        { type: 'separator' },
        { label: '剪切', accelerator: 'CmdOrCtrl+X', click: () => sendMenuCommand('edit:cut') },
        { label: '复制', accelerator: 'CmdOrCtrl+C', click: () => sendMenuCommand('edit:copy') },
        { label: '粘贴', accelerator: 'CmdOrCtrl+V', click: () => sendMenuCommand('edit:paste') },
        { label: '全选', accelerator: 'CmdOrCtrl+A', click: () => sendMenuCommand('edit:selectAll') }
      ]
    },
    {
      label: '工具',
      submenu: [
        { label: 'AI 助手（默认关闭）', click: () => sendMenuCommand('openAi') },
        { label: 'WebDAV 同步（默认关闭）', click: () => sendMenuCommand('openWebDav') },
        { type: 'separator' },
        { role: 'toggleDevTools', label: '开发者工具' }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { role: 'togglefullscreen', label: '全屏' }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1000,
    minHeight: 640,
    title: '思明 - 未命名',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 },
    backgroundColor: '#f5f6f8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })

  // Deny any popup windows or external navigations from renderer
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault()
    }
  })

  mainWindow.on('close', event => {
    if (isDocumentDirty && mainWindow) {
      const choice = dialog.showMessageBoxSync(mainWindow, {
        type: 'question',
        buttons: ['取消', '不保存直接关闭'],
        defaultId: 0,
        cancelId: 0,
        title: '有未保存的改动',
        message: '当前思维导图有未保存的修改，确定要关闭吗？'
      })
      if (choice === 0) {
        event.preventDefault()
      }
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  const indexPath = path.join(__dirname, '..', 'index.html')
  mainWindow.loadFile(indexPath)
}

function registerIpcHandlers(): void {
  ipcMain.handle('doc:getInitial', () => {
    if (pendingOpenFilePath) {
      const p = pendingOpenFilePath
      pendingOpenFilePath = null
      const res = readSmmFile(p)
      if (res.ok) return res
    }
    return {
      ok: true,
      filePath: null,
      name: '未命名',
      data: createDefaultMindMapData()
    }
  })

  ipcMain.handle('doc:new', () => ({
    ok: true,
    filePath: null,
    name: '未命名',
    data: createDefaultMindMapData()
  }))

  ipcMain.handle('doc:openDialog', async () => {
    const filePath = await showOpenSmmDialog(mainWindow)
    if (!filePath) return { ok: false, canceled: true }
    authorizeFilePath(filePath)
    const res = readSmmFile(filePath)
    if (res.ok) {
      addRecentFile(filePath)
    }
    return res
  })

  ipcMain.handle('doc:openPath', (_event, filePath: string) => {
    if (!filePath || !isAuthorizedFilePath(filePath)) {
      return { ok: false, error: '拒绝访问未授权的文件路径，请通过打开对话框选择文件' }
    }
    const res = readSmmFile(filePath)
    if (res.ok) {
      addRecentFile(filePath)
    }
    return res
  })

  ipcMain.handle(
    'doc:save',
    async (
      _event,
      payload: { filePath?: string | null; data: Record<string, unknown>; defaultName?: string }
    ) => {
      let targetPath = payload.filePath || null
      if (targetPath && !isAuthorizedFilePath(targetPath)) {
        return { ok: false, filePath: targetPath, name: '', error: '拒绝写入未授权的文件路径' }
      }
      if (!targetPath) {
        targetPath = await showSaveSmmDialog(mainWindow, payload.defaultName || '未命名')
        if (!targetPath) return { ok: false, canceled: true }
        authorizeFilePath(targetPath)
      }
      const res = saveSmmFile(targetPath, payload.data)
      if (res.ok) {
        saveHistorySnapshot(targetPath, payload.data, 'save')
      }
      return res
    }
  )

  ipcMain.handle(
    'doc:saveAs',
    async (_event, payload: { data: Record<string, unknown>; defaultName?: string }) => {
      const targetPath = await showSaveSmmDialog(mainWindow, payload.defaultName || '未命名')
      if (!targetPath) return { ok: false, canceled: true }
      authorizeFilePath(targetPath)
      const res = saveSmmFile(targetPath, payload.data)
      if (res.ok) {
        saveHistorySnapshot(targetPath, payload.data, 'saveas')
      }
      return res
    }
  )

  ipcMain.handle('doc:reveal', (_event, filePath: string) => revealInFinder(filePath))

  ipcMain.on('doc:setDirty', (_event, payload: { dirty: boolean; title: string }) => {
    isDocumentDirty = Boolean(payload.dirty)
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setDocumentEdited(isDocumentDirty)
      mainWindow.setTitle(payload.title || '思明')
    }
  })

  // Recent
  ipcMain.handle('recent:list', () => getRecentFiles())
  ipcMain.handle('recent:remove', (_e, filePath: string) => removeRecentFile(filePath))
  ipcMain.handle('recent:clear', () => clearRecentFiles())

  // History
  ipcMain.handle(
    'history:save',
    (_e, payload: { docKey: string; data: Record<string, unknown>; reason?: string }) =>
      saveHistorySnapshot(payload.docKey, payload.data, payload.reason || 'auto')
  )
  ipcMain.handle('history:list', (_e, docKey: string) => listHistorySnapshots(docKey))
  ipcMain.handle('history:read', (_e, snapshotPath: string) => readHistorySnapshot(snapshotPath))
  ipcMain.handle('history:delete', (_e, snapshotPath: string) => deleteHistorySnapshot(snapshotPath))
  ipcMain.handle('history:openDir', (_e, docKey: string) => openHistoryDir(docKey))

  // Settings & dialogs
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:update', (_e, patch: Record<string, unknown>) => updateSettings(patch))
  ipcMain.handle('dialog:selectFolder', () => showSelectFolderDialog(mainWindow))

  // AI
  ipcMain.handle('ai:preview', (_e, payload: AiRequestInput) => runAiPreview(payload))

  // Cloud Drive (iCloud / Google Drive / OneDrive / Dropbox)
  ipcMain.handle('cloud:detect', () => detectCloudDrives())
  ipcMain.handle('cloud:list', (_e, dirPath: string) => listSmmInDir(dirPath))
  ipcMain.handle('cloud:sync', () => syncCloudFolderNow())

  // WebDAV (optional)
  ipcMain.handle('webdav:test', () => testWebDavConnection())
  ipcMain.handle('webdav:sync', () => syncWebDavNow())

  // Security Audit
  ipcMain.handle('security:audit', () => getNetworkAuditSnapshot())

  // Native Chromium WebContents edit actions (reliable copy/paste/cut/undo/redo inside inputs & Quill)
  ipcMain.on('edit:native', (event, action: string) => {
    const wc = event.sender
    if (!wc || wc.isDestroyed()) return
    if (action === 'undo') wc.undo()
    else if (action === 'redo') wc.redo()
    else if (action === 'cut') wc.cut()
    else if (action === 'copy') wc.copy()
    else if (action === 'paste') wc.paste()
    else if (action === 'selectAll') wc.selectAll()
  })

  ipcMain.handle('clipboard:readText', () => clipboard.readText())
}

// macOS file association: double-clicking a .smm file
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  authorizeFilePath(filePath)
  if (mainWindow && !mainWindow.isDestroyed()) {
    sendMenuCommand('openFilePath', filePath)
  } else {
    pendingOpenFilePath = filePath
  }
})

app.whenReady().then(() => {
  installRendererNetworkGuard()
  registerIpcHandlers()
  buildAppMenu()
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
