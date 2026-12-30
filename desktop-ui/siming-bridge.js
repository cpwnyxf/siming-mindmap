/* 思明（Siming）桌面端桥接与交互层 — 零外联、原子保存、未知字段无损保留 */
;(function () {
  const api = window.simingAPI
  if (!api) return

  const KNOWN_TOP_KEYS = new Set(['root', 'layout', 'theme', 'view'])

  const state = {
    tabs: [],
    activeTabId: null,
    filePath: null,
    docName: '未命名',
    dirty: false,
    zenMode: false,
    mindMap: null,
    mindMapData: null,
    originalExtras: {},
    mindMapConfig: {},
    localConfig: null,
    lang: 'zh',
    settings: null
  }

  let tabSeq = 1
  let suppressDirtyUntil = 0

  function markProgrammaticLoad(ms = 600) {
    suppressDirtyUntil = Date.now() + ms
  }

  function syncActiveTabFromState() {
    const tab = state.tabs.find(t => t.id === state.activeTabId)
    if (!tab) return
    tab.filePath = state.filePath
    tab.docName = state.docName
    tab.dirty = state.dirty
    tab.mindMapData = getCurrentFullData()
    tab.originalExtras = state.originalExtras
  }

  function renderTabbar() {
    const bar = document.getElementById('siming-tabbar')
    if (!bar) return
    bar.innerHTML = ''
    for (const tab of state.tabs) {
      const el = document.createElement('div')
      el.className = `sm-tab ${tab.id === state.activeTabId ? 'active' : ''}`
      el.title = tab.filePath || tab.docName
      el.innerHTML = `<span class="sm-tab-name"></span>${tab.dirty ? '<span class="sm-dirty-dot">●</span>' : ''}`
      el.querySelector('.sm-tab-name').textContent = tab.docName
      el.onclick = () => switchToTab(tab.id)

      if (state.tabs.length > 1) {
        const closeBtn = document.createElement('button')
        closeBtn.className = 'sm-tab-close'
        closeBtn.textContent = '×'
        closeBtn.title = '关闭标签页 (⌘W)'
        closeBtn.onclick = e => {
          e.stopPropagation()
          closeTab(tab.id)
        }
        el.appendChild(closeBtn)
      }
      bar.appendChild(el)
    }
    const addBtn = document.createElement('button')
    addBtn.className = 'sm-tab-add'
    addBtn.textContent = '+'
    addBtn.title = '新建导图标签页 (⌘T)'
    addBtn.onclick = () => createNewTab()
    bar.appendChild(addBtn)
  }

  function switchToTab(tabId) {
    if (tabId === state.activeTabId) return
    syncActiveTabFromState()
    const target = state.tabs.find(t => t.id === tabId)
    if (!target) return
    markProgrammaticLoad()
    state.activeTabId = target.id
    state.filePath = target.filePath
    state.docName = target.docName
    state.dirty = target.dirty
    state.originalExtras = target.originalExtras || {}
    state.mindMapData = target.mindMapData
    if (state.mindMap && typeof state.mindMap.setFullData === 'function') {
      if (target.mindMapData && target.mindMapData.root) {
        state.mindMap.setFullData(target.mindMapData)
      } else {
        state.mindMap.setData(target.mindMapData)
      }
    }
    updateTitleAndTopbar()
  }

  async function createNewTab(doc = null) {
    syncActiveTabFromState()
    const d = doc || (await api.newDocument())
    markProgrammaticLoad()
    const id = `tab-${tabSeq++}`
    const tab = {
      id,
      filePath: d.filePath || null,
      docName: d.name || `未命名 ${tabSeq - 1}`,
      dirty: false,
      originalExtras: extractExtras(d.data),
      mindMapData: d.data
    }
    state.tabs.push(tab)
    state.activeTabId = id
    state.filePath = tab.filePath
    state.docName = tab.docName
    state.dirty = false
    state.originalExtras = tab.originalExtras
    state.mindMapData = tab.mindMapData
    if (state.mindMap && typeof state.mindMap.setFullData === 'function') {
      if (tab.mindMapData && tab.mindMapData.root) {
        state.mindMap.setFullData(tab.mindMapData)
      } else {
        state.mindMap.setData(tab.mindMapData)
      }
    }
    updateTitleAndTopbar()
  }

  function closeTab(tabId, force = false) {
    if (state.tabs.length <= 1) return
    const idx = state.tabs.findIndex(t => t.id === tabId)
    if (idx === -1) return
    const tab = state.tabs[idx]
    if (!force && tab.dirty) {
      const msg = document.createElement('div')
      msg.textContent = `标签页「${tab.docName}」有未保存的修改，是否先保存再关闭？`
      openModal('关闭未保存的标签页', msg, [
        { label: '取消', onClick: closeModal },
        {
          label: '不保存关闭',
          danger: true,
          onClick: () => {
            closeModal()
            closeTab(tabId, true)
          }
        },
        {
          label: '保存并关闭',
          primary: true,
          onClick: async () => {
            closeModal()
            if (state.activeTabId !== tabId) switchToTab(tabId)
            if (await handleSave(false) && !tab.dirty) closeTab(tabId, true)
          }
        }
      ])
      return
    }
    clearTimeout(tab.autoSaveTimer)
    state.tabs.splice(idx, 1)
    if (state.activeTabId === tabId) {
      const next = state.tabs[Math.max(0, idx - 1)]
      state.activeTabId = null
      switchToTab(next.id)
    } else {
      renderTabbar()
    }
  }

  function setZenMode(on) {
    state.zenMode = Boolean(on)
    document.body.classList.toggle('sm-zen', state.zenMode)
    const exitBtn = document.getElementById('siming-zen-exit')
    if (exitBtn) exitBtn.style.display = state.zenMode ? 'block' : 'none'
    if (state.zenMode && window.$store) {
      window.$store.commit('setActiveSidebar', '')
    }
    setTimeout(() => {
      if (state.mindMap && typeof state.mindMap.resize === 'function') {
        state.mindMap.resize()
      }
    }, 60)
  }

  function showToast(msg, ms = 2600) {
    const existing = document.querySelector('.sm-toast')
    if (existing) existing.remove()
    const el = document.createElement('div')
    el.className = 'sm-toast'
    el.textContent = msg
    document.body.appendChild(el)
    setTimeout(() => el.remove(), ms)
  }

  function extractExtras(raw) {
    const extras = {}
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(raw)) {
        if (!KNOWN_TOP_KEYS.has(k)) {
          extras[k] = raw[k]
        }
      }
    }
    return extras
  }

  function mergeWithExtras(data) {
    return {
      ...state.originalExtras,
      ...(data || {})
    }
  }

  function getDocKey() {
    return state.filePath || `untitled:${state.docName}`
  }

  function updateTitleAndTopbar() {
    const anyDirty = state.dirty || state.tabs.some(t => t.id !== state.activeTabId && t.dirty)
    const title = `思明 - ${state.docName}${state.dirty ? ' *' : ''}`
    api.setWindowDirty(anyDirty, title)
    const curTab = state.tabs.find(t => t.id === state.activeTabId)
    if (curTab) {
      curTab.filePath = state.filePath
      curTab.docName = state.docName
      curTab.dirty = state.dirty
    }
    renderTopbar()
    renderTabbar()
  }

  function getCurrentFullData() {
    if (state.mindMap && typeof state.mindMap.getData === 'function') {
      return mergeWithExtras(state.mindMap.getData(true))
    }
    return mergeWithExtras(state.mindMapData)
  }

  function loadDocumentIntoEditor(doc) {
    const tab = state.tabs.find(t => t.id === state.activeTabId)
    if (tab) {
      clearTimeout(tab.autoSaveTimer)
      tab.documentToken = Symbol()
      tab.revision = 0
    }
    markProgrammaticLoad()
    state.filePath = doc.filePath || null
    state.docName = doc.name || '未命名'
    state.originalExtras = extractExtras(doc.data)
    state.mindMapData = doc.data
    state.dirty = false
    if (state.mindMap && typeof state.mindMap.setFullData === 'function') {
      if (doc.data && doc.data.root) {
        state.mindMap.setFullData(doc.data)
      } else {
        state.mindMap.setData(doc.data)
      }
    }
    updateTitleAndTopbar()
  }

  async function handleNew() {
    await createNewTab()
    showToast('已新建空白导图标签页')
  }

  async function handleOpen() {
    const res = await api.openFileDialog()
    if (res.canceled) return
    if (!res.ok) {
      showToast(res.error || '打开文件失败', 4000)
      return
    }
    const existing = state.tabs.find(t => t.filePath && t.filePath === res.filePath)
    if (existing) {
      switchToTab(existing.id)
    } else if (!state.filePath && !state.dirty && state.tabs.length === 1) {
      loadDocumentIntoEditor(res)
    } else {
      await createNewTab(res)
    }
    showToast(`已打开：${res.name}`)
  }

  async function handleOpenPath(filePath) {
    const res = await api.openFilePath(filePath)
    if (!res.ok) {
      showToast(res.error || '打开文件失败', 4000)
      return
    }
    const existing = state.tabs.find(t => t.filePath && t.filePath === res.filePath)
    if (existing) {
      switchToTab(existing.id)
    } else if (!state.filePath && !state.dirty && state.tabs.length === 1) {
      loadDocumentIntoEditor(res)
    } else {
      await createNewTab(res)
    }
    showToast(`已打开：${res.name}`)
  }

  function markEdited() {
    const tab = state.tabs.find(t => t.id === state.activeTabId)
    if (tab) tab.revision = (tab.revision || 0) + 1
    state.dirty = true
  }

  async function handleSave(asNew = false) {
    const tab = state.tabs.find(t => t.id === state.activeTabId)
    if (!tab) return false
    // Flush any active node or associative-line text edit before reading data
    if (state.mindMap && state.mindMap.renderer && state.mindMap.renderer.textEdit) {
      if (state.mindMap.renderer.textEdit.isShowTextEdit()) {
        state.mindMap.renderer.textEdit.hideEditTextBox()
      }
    }
    if (state.mindMap && state.mindMap.associativeLine && state.mindMap.associativeLine.showTextEdit) {
      state.mindMap.associativeLine.hideEditTextBox()
    }
    return saveTab(tab, asNew, false)
  }

  async function saveTab(tab, asNew, auto) {
    const token = tab.documentToken
    const live = () => state.tabs.includes(tab) && tab.documentToken === token
    const current = () => state.activeTabId === tab.id
    // Writes on a single file must finish in order, including Save As and autosave.
    const waiting = Boolean(tab.saving)
    while (tab.saving) await tab.saving
    if (!live()) return false
    const dirty = current() ? state.dirty : tab.dirty
    if ((auto || waiting) && !asNew && !dirty) return true
    const revision = tab.revision
    const filePath = tab.filePath
    const defaultName = tab.docName
    const data = current() ? getCurrentFullData() : tab.mindMapData
    const write = async () => {
      try {
        if (auto && !filePath) {
          if (Date.now() - (tab.lastHistoryAt || 0) > 120000) {
            await api.saveHistorySnapshot({ docKey: 'untitled:' + defaultName, data, reason: 'autosave' })
            if (live()) tab.lastHistoryAt = Date.now()
          }
          return false
        }
        const res = asNew
          ? await api.saveAsDocument({ data, defaultName })
          : await api.saveDocument({ filePath, data, defaultName })
        if (!live() || tab.filePath !== filePath || res.canceled) return false
        if (!res.ok) throw new Error(res.error || '保存失败')
        tab.filePath = res.filePath
        tab.docName = res.name
        tab.lastHistoryAt = Date.now()
        if (tab.revision === revision) tab.dirty = false
        if (current()) {
          state.filePath = tab.filePath
          state.docName = tab.docName
          state.dirty = tab.dirty
        }
        updateTitleAndTopbar()
        if (!auto) showToast(tab.dirty ? '已保存上一版，仍有新修改' : '已保存：' + res.name + '.smm')
        return !tab.dirty
      } catch (error) {
        if (live()) showToast(error.message || '保存失败', 4000)
        return false
      }
    }
    tab.saving = write()
    try { return await tab.saving } finally { tab.saving = null }
  }

  function scheduleAutoSave() {
    const tab = state.tabs.find(t => t.id === state.activeTabId)
    if (!tab) return
    clearTimeout(tab.autoSaveTimer)
    const sec = (state.settings && state.settings.autoSaveIntervalSec) || 30
    tab.autoSaveTimer = setTimeout(() => saveTab(tab, false, true), sec * 1000)
  }

  function closeModal() {
    const host = document.getElementById('siming-modals')
    if (host) host.innerHTML = ''
  }

  function openModal(title, bodyEl, footerButtons = []) {
    const host = document.getElementById('siming-modals')
    host.innerHTML = ''
    const mask = document.createElement('div')
    mask.className = 'sm-modal-mask'
    mask.addEventListener('click', e => {
      if (e.target === mask) closeModal()
    })

    const modal = document.createElement('div')
    modal.className = 'sm-modal'

    const header = document.createElement('div')
    header.className = 'sm-modal-header'
    const t = document.createElement('span')
    t.textContent = title
    const closeBtn = document.createElement('button')
    closeBtn.className = 'sm-btn'
    closeBtn.textContent = '关闭'
    closeBtn.onclick = closeModal
    header.append(t, closeBtn)

    const body = document.createElement('div')
    body.className = 'sm-modal-body'
    body.appendChild(bodyEl)

    const footer = document.createElement('div')
    footer.className = 'sm-modal-footer'
    for (const btnSpec of footerButtons) {
      const b = document.createElement('button')
      b.className = `sm-btn ${btnSpec.primary ? 'sm-btn-primary' : ''} ${btnSpec.danger ? 'sm-btn-danger' : ''}`
      b.textContent = btnSpec.label
      b.onclick = btnSpec.onClick
      footer.appendChild(b)
    }

    modal.append(header, body)
    if (footerButtons.length) modal.appendChild(footer)
    mask.appendChild(modal)
    host.appendChild(mask)
  }

  async function openRecentModal() {
    const list = await api.getRecentFiles()
    const wrap = document.createElement('div')
    wrap.className = 'sm-list'
    if (!list.length) {
      wrap.textContent = '暂无最近打开的 .smm 文件。'
    } else {
      for (const item of list) {
        const row = document.createElement('div')
        row.className = 'sm-list-item'
        const main = document.createElement('div')
        main.className = 'sm-list-item-main'
        main.innerHTML = `<div class="sm-list-item-title"></div><div class="sm-list-item-sub"></div>`
        main.querySelector('.sm-list-item-title').textContent = item.name
        main.querySelector('.sm-list-item-sub').textContent = item.path

        const openBtn = document.createElement('button')
        openBtn.className = 'sm-btn sm-btn-primary'
        openBtn.textContent = '打开'
        openBtn.onclick = async () => {
          closeModal()
          await handleOpenPath(item.path)
        }

        const revealBtn = document.createElement('button')
        revealBtn.className = 'sm-btn'
        revealBtn.textContent = '访达'
        revealBtn.onclick = () => api.revealInFinder(item.path)

        const rmBtn = document.createElement('button')
        rmBtn.className = 'sm-btn sm-btn-danger'
        rmBtn.textContent = '移除'
        rmBtn.onclick = async () => {
          await api.removeRecentFile(item.path)
          openRecentModal()
        }

        row.append(main, openBtn, revealBtn, rmBtn)
        wrap.appendChild(row)
      }
    }
    openModal('最近文件', wrap, [
      {
        label: '清空列表',
        danger: true,
        onClick: async () => {
          await api.clearRecentFiles()
          openRecentModal()
        }
      }
    ])
  }

  async function openHistoryModal() {
    const docKey = getDocKey()
    const list = await api.listHistorySnapshots(docKey)
    const wrap = document.createElement('div')
    wrap.className = 'sm-list'

    const info = document.createElement('div')
    info.className = 'sm-list-item-sub'
    info.textContent = `当前文档：${state.docName}（共 ${list.length} 个本地快照）`
    wrap.appendChild(info)

    if (!list.length) {
      const empty = document.createElement('div')
      empty.textContent = '暂无历史快照。每次手动保存或点击下方「立即存快照」都会留存一份。'
      wrap.appendChild(empty)
    } else {
      for (const snap of list) {
        const row = document.createElement('div')
        row.className = 'sm-list-item'
        const main = document.createElement('div')
        main.className = 'sm-list-item-main'
        main.innerHTML = `<div class="sm-list-item-title"></div><div class="sm-list-item-sub"></div>`
        main.querySelector('.sm-list-item-title').textContent = new Date(snap.createdAt).toLocaleString('zh-CN')
        main.querySelector('.sm-list-item-sub').textContent = `${snap.name} · ${(snap.size / 1024).toFixed(1)} KB`

        const restoreBtn = document.createElement('button')
        restoreBtn.className = 'sm-btn sm-btn-primary'
        restoreBtn.textContent = '恢复此版本'
        restoreBtn.onclick = async () => {
          const snapData = await api.readHistorySnapshot(snap.path)
          await api.saveHistorySnapshot({ docKey, data: getCurrentFullData(), reason: 'before-restore' })
          if (state.mindMap) {
            state.mindMap.setFullData(snapData)
          }
          state.mindMapData = snapData
          markEdited()
          updateTitleAndTopbar()
          closeModal()
          showToast('已恢复历史快照（恢复前当前版本已自动备份）')
        }

        const delBtn = document.createElement('button')
        delBtn.className = 'sm-btn sm-btn-danger'
        delBtn.textContent = '删除'
        delBtn.onclick = async () => {
          await api.deleteHistorySnapshot(snap.path)
          openHistoryModal()
        }

        row.append(main, restoreBtn, delBtn)
        wrap.appendChild(row)
      }
    }

    openModal('本地历史版本', wrap, [
      {
        label: '打开快照目录',
        onClick: () => api.openHistoryDir(docKey)
      },
      {
        label: '立即存快照',
        primary: true,
        onClick: async () => {
          await api.saveHistorySnapshot({ docKey, data: getCurrentFullData(), reason: 'manual' })
          showToast('已创建本地快照')
          openHistoryModal()
        }
      }
    ])
  }

  function convertDraftToMindMapNode(draft) {
    return {
      data: { text: draft.text || '未命名' },
      children: Array.isArray(draft.children)
        ? draft.children.map(convertDraftToMindMapNode)
        : []
    }
  }

  function renderTreeText(node, depth = 0) {
    const indent = '  '.repeat(depth)
    let out = `${indent}- ${node.text}\n`
    if (Array.isArray(node.children)) {
      for (const c of node.children) {
        out += renderTreeText(c, depth + 1)
      }
    }
    return out
  }

  function getSelectedNodeContext() {
    if (!state.mindMap || !state.mindMap.renderer) return null
    const active = state.mindMap.renderer.activeNodeList || []
    if (!active.length) return null
    const node = active[0]
    const rawText = (node.nodeData && node.nodeData.data && node.nodeData.data.text) || ''
    const plain = rawText.replace(/<[^>]+>/g, '').trim()
    const serialize = n => ({
      text: ((n.data && n.data.text) || '').replace(/<[^>]+>/g, '').trim(),
      children: (n.children || []).map(serialize)
    })
    return {
      node,
      plain,
      subtreeText: renderTreeText(serialize(node.nodeData))
    }
  }

  async function openAiModal() {
    state.settings = await api.getSettings()
    const aiCfg = state.settings.ai
    const selected = getSelectedNodeContext()
    let previewResult = null

    const wrap = document.createElement('div')
    wrap.style.display = 'flex'
    wrap.style.flexDirection = 'column'
    wrap.style.gap = '12px'

    const statusLine = document.createElement('div')
    statusLine.className = 'sm-row'
    statusLine.innerHTML = `<span class="sm-badge ${aiCfg.enabled ? 'sm-badge-on' : ''}">${aiCfg.enabled ? 'AI 已启用' : 'AI 默认关闭'}</span>`
    const cfgBtn = document.createElement('button')
    cfgBtn.className = 'sm-btn'
    cfgBtn.textContent = '配置 AI 服务'
    cfgBtn.onclick = () => openSettingsModal('ai')
    statusLine.appendChild(cfgBtn)
    wrap.appendChild(statusLine)

    const actionField = document.createElement('div')
    actionField.className = 'sm-field'
    actionField.innerHTML = `<label>操作类型</label>
      <select class="sm-select" id="sm-ai-action">
        <option value="generate">生成新导图</option>
        <option value="expand" ${selected ? 'selected' : ''}>续写选中节点（${selected ? selected.plain : '未选中节点'}）</option>
        <option value="organize">整理优化选中分支</option>
      </select>`
    wrap.appendChild(actionField)

    const promptField = document.createElement('div')
    promptField.className = 'sm-field'
    promptField.innerHTML = `<label>指令说明</label>
      <textarea class="sm-textarea" id="sm-ai-prompt" placeholder="例如：围绕义乌毛绒玩具外贸出货流程生成思维导图"></textarea>`
    wrap.appendChild(promptField)

    const submitPreviewBox = document.createElement('div')
    submitPreviewBox.className = 'sm-field'
    submitPreviewBox.innerHTML = `<label>将发送给 AI 的内容（发送前确认）</label><pre class="sm-pre" id="sm-ai-outgoing"></pre>`
    wrap.appendChild(submitPreviewBox)

    const resultBox = document.createElement('div')
    resultBox.className = 'sm-field'
    resultBox.style.display = 'none'
    resultBox.innerHTML = `<label>AI 生成预览（确认后才写入导图，支持 Cmd+Z 撤销）</label><pre class="sm-pre" id="sm-ai-result"></pre>`
    wrap.appendChild(resultBox)

    const actionSel = wrap.querySelector('#sm-ai-action')
    const promptInput = wrap.querySelector('#sm-ai-prompt')
    const outgoingPre = wrap.querySelector('#sm-ai-outgoing')
    const resultPre = wrap.querySelector('#sm-ai-result')

    function refreshOutgoing() {
      const act = actionSel.value
      const ctx = act === 'generate' ? '' : selected ? selected.subtreeText : '（当前未选中节点）'
      const target = aiCfg.provider === 'codex'
        ? `ChatGPT OAuth（模型：${aiCfg.codexModel}）`
        : `${aiCfg.baseUrl || '未配置'}（模型：${aiCfg.model || '未配置'}）`
      outgoingPre.textContent = ctx
        ? `目标服务：${target}\n指令：${promptInput.value || '（请填写）'}\n选中分支：\n${ctx}`
        : `目标服务：${target}\n指令：${promptInput.value || '（请填写）'}`
    }
    actionSel.onchange = refreshOutgoing
    promptInput.oninput = refreshOutgoing
    refreshOutgoing()

    openModal('AI 助手（预览后应用）', wrap, [
      {
        label: '发送并预览',
        primary: true,
        onClick: async () => {
          const act = actionSel.value
          if (act !== 'generate' && !selected) {
            showToast('请先在画布中选中一个节点')
            return
          }
          const prompt = promptInput.value.trim() || (act === 'expand' ? '请续写该节点的子分支' : act === 'organize' ? '请整理并优化此分支结构' : '')
          if (!prompt) {
            showToast('请输入指令说明')
            return
          }
          resultBox.style.display = 'flex'
          resultPre.textContent = '正在请求 AI 生成预览...'
          const res = await api.runAiPreview({
            action: act,
            prompt,
            contextText: act === 'generate' ? '' : selected.subtreeText
          })
          if (!res.ok) {
            previewResult = null
            resultPre.textContent = res.error || '生成失败'
            return
          }
          previewResult = res
          resultPre.textContent = renderTreeText(res.tree)
        }
      },
      {
        label: '确认应用到导图',
        onClick: async () => {
          if (!previewResult || !previewResult.tree) {
            showToast('请先点击「发送并预览」')
            return
          }
          if (!state.mindMap) return
          if (previewResult.action === 'generate') {
            const nextRoot = convertDraftToMindMapNode(previewResult.tree)
            const newDoc = {
              filePath: null,
              name: previewResult.tree.text.slice(0, 20) || 'AI 生成导图',
              data: {
                root: nextRoot,
                layout: 'logicalStructure',
                theme: { template: state.settings && state.settings.darkMode ? 'dark4' : 'classic4', config: {} },
                view: null
              }
            }
            await createNewTab(newDoc)
            markEdited()
            updateTitleAndTopbar()
            closeModal()
            showToast('已在新标签页生成 AI 导图（原导图未受影响）')
            return
          }
          await api.saveHistorySnapshot({
            docKey: getDocKey(),
            data: getCurrentFullData(),
            reason: 'before-ai'
          })
          if (previewResult.action === 'expand' && selected) {
            const kids = (previewResult.tree.children || []).map(convertDraftToMindMapNode)
            if (kids.length) {
              state.mindMap.execCommand('INSERT_MULTI_CHILD_NODE', [selected.node], kids)
            }
          } else if (previewResult.action === 'organize' && selected) {
            const nextNode = convertDraftToMindMapNode(previewResult.tree)
            state.mindMap.execCommand('SET_NODE_TEXT', selected.node, nextNode.data.text)
            if (nextNode.children.length) {
              state.mindMap.execCommand('INSERT_MULTI_CHILD_NODE', [selected.node], nextNode.children)
            }
          }
          markEdited()
          updateTitleAndTopbar()
          closeModal()
          showToast('已应用 AI 结果（可按 ⌘Z 撤销，并在历史版本留存备份）')
        }
      }
    ])
  }

  async function openWebDavModal() {
    const [settings, drives] = await Promise.all([
      api.getSettings(),
      api.detectCloudDrives()
    ])
    state.settings = settings
    const cloudCfg = settings.cloudDrive || { enabled: false, localDir: '', cloudDir: '' }
    const wdCfg = settings.webdav || { enabled: false, url: '', localDir: '', remoteDir: '/SimingMindMap' }

    const wrap = document.createElement('div')
    wrap.style.display = 'flex'
    wrap.style.flexDirection = 'column'
    wrap.style.gap = '12px'

    // Detected macOS cloud drives (iCloud Drive / Google Drive / etc.)
    const driveSection = document.createElement('div')
    driveSection.className = 'sm-field'
    const driveLabel = document.createElement('label')
    driveLabel.textContent = '云盘同步（推荐：自动识别本机 iCloud Drive / Google Drive 等云盘）'
    driveSection.appendChild(driveLabel)

    const driveRow = document.createElement('div')
    driveRow.className = 'sm-row'
    driveRow.style.flexWrap = 'wrap'
    if (drives.length) {
      for (const d of drives) {
        const b = document.createElement('button')
        b.className = 'sm-btn'
        b.textContent = `使用 ${d.label}`
        b.onclick = async () => {
          state.settings = await api.updateSettings({
            cloudDrive: { enabled: true, provider: d.provider, cloudDir: d.defaultSyncDir }
          })
          showToast(`已选定云盘目录：${d.defaultSyncDir}`)
          openWebDavModal()
        }
        driveRow.appendChild(b)
      }
    } else {
      const hint = document.createElement('span')
      hint.className = 'sm-list-item-sub'
      hint.textContent = '未检测到默认云盘，可手动选择任意云盘目录。'
      driveRow.appendChild(hint)
    }
    const pickCloudBtn = document.createElement('button')
    pickCloudBtn.className = 'sm-btn'
    pickCloudBtn.textContent = '自定义云盘目录'
    pickCloudBtn.onclick = async () => {
      const dir = await api.selectFolderDialog()
      if (!dir) return
      state.settings = await api.updateSettings({
        cloudDrive: { enabled: true, provider: 'custom', cloudDir: dir }
      })
      openWebDavModal()
    }
    driveRow.appendChild(pickCloudBtn)
    driveSection.appendChild(driveRow)
    wrap.appendChild(driveSection)

    const localRow = document.createElement('div')
    localRow.className = 'sm-field'
    localRow.innerHTML = `<label>本地导图目录（与云盘目录一致时直接保存在云盘中；不一致时按下方按钮双向同步）</label>`
    const localPicker = document.createElement('div')
    localPicker.className = 'sm-row'
    const localInput = document.createElement('input')
    localInput.className = 'sm-input'
    localInput.readOnly = true
    localInput.value = cloudCfg.localDir || '（未选择）'
    const pickLocalBtn = document.createElement('button')
    pickLocalBtn.className = 'sm-btn'
    pickLocalBtn.textContent = '选本地目录'
    pickLocalBtn.onclick = async () => {
      const dir = await api.selectFolderDialog()
      if (!dir) return
      state.settings = await api.updateSettings({ cloudDrive: { localDir: dir } })
      openWebDavModal()
    }
    localPicker.append(localInput, pickLocalBtn)
    localRow.appendChild(localPicker)
    wrap.appendChild(localRow)

    const summary = document.createElement('pre')
    summary.className = 'sm-pre'
    summary.textContent = [
      `云盘状态：${cloudCfg.enabled ? '已启用' : '默认关闭'}`,
      `云盘目录：${cloudCfg.cloudDir || '未选择'}`,
      `安全规则：直接走系统云盘，思明本身零额外外联；双边修改保留冲突副本；删除不跨设备传播。`,
      `---`,
      `可选 WebDAV：${wdCfg.enabled ? `已启用 (${wdCfg.url || '未填地址'})` : '未启用（可在「设置」里按需配置）'}`
    ].join('\n')
    wrap.appendChild(summary)

    const logPre = document.createElement('pre')
    logPre.className = 'sm-pre'
    logPre.style.display = 'none'
    wrap.appendChild(logPre)

    openModal('云盘同步（iCloud / Google Drive / 可选 WebDAV）', wrap, [
      {
        label: '打开云盘目录',
        onClick: () => {
          if (cloudCfg.cloudDir) api.revealInFinder(cloudCfg.cloudDir)
          else showToast('请先选择云盘目录')
        }
      },
      {
        label: '执行云盘同步',
        primary: true,
        onClick: async () => {
          logPre.style.display = 'block'
          logPre.textContent = '正在同步云盘 .smm 文件...'
          const res = await api.syncCloudFolderNow()
          logPre.textContent = [
            res.message,
            res.uploaded.length ? `同步到云盘：${res.uploaded.join(', ')}` : '',
            res.downloaded.length ? `拉取到本地：${res.downloaded.join(', ')}` : '',
            res.conflicts.length
              ? `冲突双留：${res.conflicts.map(c => `${c.file} -> ${c.conflictCopy}`).join(', ')}`
              : '',
            res.errors.length ? `失败：${res.errors.map(e => `${e.file}: ${e.error}`).join('; ')}` : ''
          ]
            .filter(Boolean)
            .join('\n')
        }
      },
      ...(wdCfg.enabled
        ? [
            {
              label: 'WebDAV 同步',
              onClick: async () => {
                logPre.style.display = 'block'
                logPre.textContent = '正在执行可选 WebDAV 同步...'
                const res = await api.syncWebDavNow()
                logPre.textContent = res.message
              }
            }
          ]
        : [])
    ])
  }

  async function openSettingsModal() {
    state.settings = await api.getSettings()
    const s = state.settings
    const wrap = document.createElement('div')
    wrap.style.display = 'flex'
    wrap.style.flexDirection = 'column'
    wrap.style.gap = '14px'

    wrap.innerHTML = `
      <div class="sm-field">
        <label><input type="checkbox" id="sm-set-ai-en" ${s.ai.enabled ? 'checked' : ''}/> 启用 AI 助手</label>
      </div>
      <div class="sm-field">
        <label for="sm-set-ai-provider">连接方式</label>
        <select class="sm-select" id="sm-set-ai-provider">
          <option value="codex">ChatGPT OAuth（使用本机 Codex 登录）</option>
          <option value="apiKey">OpenAI 兼容接口（API Key）</option>
        </select>
      </div>
      <div class="sm-field" id="sm-set-ai-codex-fields">
        <label for="sm-set-ai-codex-model">模型名称</label>
        <input class="sm-input" id="sm-set-ai-codex-model" readonly />
      </div>
      <div id="sm-set-ai-key-fields">
        <div class="sm-field">
          <label>OpenAI 兼容接口地址（Base URL）</label>
          <input class="sm-input" id="sm-set-ai-url" placeholder="https://api.openai.com/v1" />
        </div>
        <div class="sm-row">
          <div class="sm-field" style="flex:1">
            <label>模型名称</label>
            <input class="sm-input" id="sm-set-ai-model" placeholder="gpt-4o-mini / deepseek-chat" />
          </div>
          <div class="sm-field" style="flex:1">
            <label>API Key（${s.ai.hasApiKey ? '已安全存入钥匙串，留空保持不变' : '未配置'}）</label>
            <input class="sm-input" type="password" id="sm-set-ai-key" placeholder="sk-..." />
          </div>
        </div>
      </div>
      <hr style="border:none;border-top:1px solid #e5e7eb;width:100%" />
      <div class="sm-field">
        <label><input type="checkbox" id="sm-set-wd-en" ${s.webdav.enabled ? 'checked' : ''}/> 启用 WebDAV 手动同步（密码仅存 macOS 钥匙串）</label>
      </div>
      <div class="sm-field">
        <label>WebDAV 服务地址</label>
        <input class="sm-input" id="sm-set-wd-url" placeholder="https://dav.example.com/dav" />
      </div>
      <div class="sm-row">
        <div class="sm-field" style="flex:1">
          <label>用户名</label>
          <input class="sm-input" id="sm-set-wd-user" />
        </div>
        <div class="sm-field" style="flex:1">
          <label>密码（${s.webdav.hasPassword ? '已存入钥匙串，留空不变' : '未配置'}）</label>
          <input class="sm-input" type="password" id="sm-set-wd-pass" />
        </div>
      </div>
      <div class="sm-field">
        <label>本地同步目录</label>
        <div class="sm-row">
          <input class="sm-input" id="sm-set-wd-local" readonly />
          <button class="sm-btn" id="sm-pick-dir" type="button">选择目录</button>
        </div>
      </div>
      <div class="sm-field">
        <label>远端目录路径</label>
        <input class="sm-input" id="sm-set-wd-remote" placeholder="/SimingMindMap" />
      </div>
    `

    const aiProvider = wrap.querySelector('#sm-set-ai-provider')
    aiProvider.value = s.ai.provider
    const showProviderFields = () => {
      const codex = aiProvider.value === 'codex'
      wrap.querySelector('#sm-set-ai-codex-fields').style.display = codex ? '' : 'none'
      wrap.querySelector('#sm-set-ai-key-fields').style.display = codex ? 'none' : 'contents'
    }
    aiProvider.onchange = showProviderFields
    showProviderFields()
    wrap.querySelector('#sm-set-ai-codex-model').value = s.ai.codexModel
    wrap.querySelector('#sm-set-ai-url').value = s.ai.baseUrl || ''
    wrap.querySelector('#sm-set-ai-model').value = s.ai.model || ''
    wrap.querySelector('#sm-set-wd-url').value = s.webdav.url || ''
    wrap.querySelector('#sm-set-wd-user').value = s.webdav.username || ''
    wrap.querySelector('#sm-set-wd-local').value = s.webdav.localDir || ''
    wrap.querySelector('#sm-set-wd-remote').value = s.webdav.remoteDir || '/SimingMindMap'

    wrap.querySelector('#sm-pick-dir').onclick = async () => {
      const dir = await api.selectFolderDialog()
      if (dir) wrap.querySelector('#sm-set-wd-local').value = dir
    }

    openModal('思明设置（AI 与 WebDAV）', wrap, [
      {
        label: '保存设置',
        primary: true,
        onClick: async () => {
          const patch = {
            ai: {
              enabled: wrap.querySelector('#sm-set-ai-en').checked,
              provider: aiProvider.value
            },
            webdav: {
              enabled: wrap.querySelector('#sm-set-wd-en').checked,
              url: wrap.querySelector('#sm-set-wd-url').value.trim(),
              username: wrap.querySelector('#sm-set-wd-user').value.trim(),
              localDir: wrap.querySelector('#sm-set-wd-local').value.trim(),
              remoteDir: wrap.querySelector('#sm-set-wd-remote').value.trim()
            }
          }
          if (aiProvider.value === 'apiKey') {
            patch.ai.baseUrl = wrap.querySelector('#sm-set-ai-url').value.trim()
            patch.ai.model = wrap.querySelector('#sm-set-ai-model').value.trim()
            const newKey = wrap.querySelector('#sm-set-ai-key').value
            if (newKey) patch.ai.apiKey = newKey
          }
          const newPass = wrap.querySelector('#sm-set-wd-pass').value
          if (newPass) patch.webdav.password = newPass

          state.settings = await api.updateSettings(patch)
          closeModal()
          renderTopbar()
          showToast('设置已保存')
        }
      }
    ])
  }

  async function openSecurityAuditModal() {
    const audit = await api.getNetworkAudit()
    const wrap = document.createElement('div')
    wrap.style.display = 'flex'
    wrap.style.flexDirection = 'column'
    wrap.style.gap = '10px'

    const pre = document.createElement('pre')
    pre.className = 'sm-pre'
    pre.textContent = [
      `渲染进程零外联拦截：已开启（所有 http/https/ws 请求在主进程直接拦截）`,
      `已拦截外联次数：${audit.blockedCount}`,
      audit.recentBlocked.length
        ? `最近拦截：\n${audit.recentBlocked.slice(0, 10).map(r => `  - [${r.resourceType}] ${r.url}`).join('\n')}`
        : '最近拦截：无（0 条外联尝试）',
      '',
      `用户主动授权的 AI / WebDAV 主进程调用：${audit.mainProcessAllowedCalls.length} 次`,
      audit.mainProcessAllowedCalls.length
        ? audit.mainProcessAllowedCalls.slice(0, 10).map(c => `  - [${c.feature}] ${c.host} (${c.timestamp})`).join('\n')
        : '  无'
    ].join('\n')

    wrap.appendChild(pre)
    openModal('思明零外联安全审计', wrap)
  }

  const ICONS = {
    undo: '<svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>',
    redo: '<svg viewBox="0 0 24 24"><path d="M15 14l5-5-5-5"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>',
    sibling: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="8" height="6" rx="2"/><rect x="13" y="14" width="8" height="6" rx="2"/><path d="M7 10v7h6"/></svg>',
    child: '<svg viewBox="0 0 24 24"><rect x="2" y="9" width="7" height="6" rx="2"/><rect x="15" y="4" width="7" height="5" rx="1.5"/><rect x="15" y="15" width="7" height="5" rx="1.5"/><path d="M9 12h3m0-5.5h3M12 6.5v11m0 0h3"/></svg>',
    relation: '<svg viewBox="0 0 24 24"><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="6" r="2.5"/><path d="M7 16.5C11 10 13 14 17 7.5"/></svg>',
    summary: '<svg viewBox="0 0 24 24"><path d="M5 5h4a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3a2 2 0 0 1-2 2H5"/><path d="M15 12h5"/></svg>',
    frame: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3" stroke-dasharray="3 2"/></svg>',
    note: '<svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>',
    tag: '<svg viewBox="0 0 24 24"><path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.2"/></svg>',
    image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-4 4-2-2-7 7"/></svg>',
    icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5s1.5 2 3.5 2 3.5-2 3.5-2"/><circle cx="9" cy="10" r="1"/><circle cx="15" cy="10" r="1"/></svg>',
    formula: '<svg viewBox="0 0 24 24"><path d="M18 5H7l5 7-5 7h11"/></svg>',
    link: '<svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.1 0l2.8-2.8a5 5 0 0 0-7.1-7.1L11 4.9"/><path d="M14 11a5 5 0 0 0-7.1 0L4.1 13.8a5 5 0 0 0 7.1 7.1L13 19.1"/></svg>',
    present: '<svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    format: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16"/></svg>',
    ai: '<svg viewBox="0 0 24 24"><path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/></svg>',
    cloud: '<svg viewBox="0 0 24 24"><path d="M18 10h-1.3A7 7 0 1 0 9 20h9a4 4 0 0 0 0-10z"/></svg>'
  }

  let fileMenuOpen = false

  function closeFileMenu() {
    fileMenuOpen = false
    const old = document.getElementById('sm-file-dropdown')
    if (old) old.remove()
  }

  function toggleFileMenu() {
    if (fileMenuOpen) {
      closeFileMenu()
      return
    }
    fileMenuOpen = true
    const menu = document.createElement('div')
    menu.id = 'sm-file-dropdown'
    menu.className = 'sm-dropdown'

    const items = [
      { label: '新建导图', kbd: '⌘N', action: handleNew },
      { label: '打开 .smm 文件...', kbd: '⌘O', action: handleOpen },
      { label: '最近文件', kbd: '', action: openRecentModal },
      { div: true },
      { label: '保存', kbd: '⌘S', action: () => handleSave(false) },
      { label: '另存为...', kbd: '⇧⌘S', action: () => handleSave(true) },
      { label: '历史版本与恢复', kbd: '', action: openHistoryModal },
      { div: true },
      { label: '导入（XMind / Markdown）', kbd: '', action: () => window.$bus && window.$bus.$emit('showImport') },
      { label: '导出（PNG / SVG / PDF / XMind）', kbd: '', action: () => window.$bus && window.$bus.$emit('showExport') },
      { div: true },
      {
        label: '在访达中显示',
        kbd: '',
        action: () => {
          if (state.filePath) api.revealInFinder(state.filePath)
          else showToast('尚未保存到本地文件，请先按 ⌘S 保存')
        }
      },
      { label: 'AI 与同步设置...', kbd: '⌘,', action: openSettingsModal }
    ]

    for (const it of items) {
      if (it.div) {
        const d = document.createElement('div')
        d.className = 'sm-menu-div'
        menu.appendChild(d)
        continue
      }
      const btn = document.createElement('button')
      btn.className = 'sm-menu-item'
      btn.innerHTML = `<span>${it.label}</span><span class="sm-kbd">${it.kbd}</span>`
      btn.onclick = () => {
        closeFileMenu()
        it.action()
      }
      menu.appendChild(btn)
    }
    document.body.appendChild(menu)
  }

  document.addEventListener('click', e => {
    if (fileMenuOpen && !e.target.closest('#sm-file-dropdown') && !e.target.closest('.sm-file-pill')) {
      closeFileMenu()
    }
  })

  function emitBus(ev, ...args) {
    if (window.$bus) window.$bus.$emit(ev, ...args)
  }

  function toggleSidebar(panel) {
    if (!window.$store) return
    const cur = window.$store.state.activeSidebar
    window.$store.commit('setActiveSidebar', cur === panel ? '' : panel)
    renderTopbar()
  }

  function toggleFormatInspector() {
    if (!window.$store) return
    const cur = window.$store.state.activeSidebar
    const formatSet = new Set(['nodeStyle', 'baseStyle', 'theme', 'structure', 'setting'])
    window.$store.commit('setActiveSidebar', formatSet.has(cur) ? '' : 'nodeStyle')
    renderTopbar()
  }

  function renderTopbar() {
    const bar = document.getElementById('siming-topbar')
    if (!bar) return
    bar.innerHTML = ''

    const activeSidebar = window.$store ? window.$store.state.activeSidebar : ''
    const isFormatOpen = new Set(['nodeStyle', 'baseStyle', 'theme', 'structure', 'setting']).has(activeSidebar)

    // Left: File dropdown pill + Undo/Redo
    const left = document.createElement('div')
    left.className = 'sm-left'

    const filePill = document.createElement('button')
    filePill.className = 'sm-file-pill'
    filePill.title = state.filePath || '点击打开文件菜单'
    filePill.innerHTML = `<span class="sm-brand-dot"></span><span class="sm-doc-name"></span>${state.dirty ? '<span class="sm-dirty-dot">●</span>' : ''}<span class="sm-caret">▾</span>`
    filePill.querySelector('.sm-doc-name').textContent = state.docName
    filePill.onclick = toggleFileMenu

    const undoBtn = document.createElement('button')
    undoBtn.className = 'sm-icon-btn'
    undoBtn.title = '撤销 (⌘Z)'
    undoBtn.innerHTML = ICONS.undo
    undoBtn.onclick = () => emitBus('execCommand', 'BACK')

    const redoBtn = document.createElement('button')
    redoBtn.className = 'sm-icon-btn'
    redoBtn.title = '重做 (⇧⌘Z)'
    redoBtn.innerHTML = ICONS.redo
    redoBtn.onclick = () => emitBus('execCommand', 'FORWARD')

    left.append(filePill, undoBtn, redoBtn)

    // Center: XMind-style Insert Toolbar
    const center = document.createElement('div')
    center.className = 'sm-center'

    const addTool = (container, iconKey, label, title, onClick, isActive = false) => {
      const b = document.createElement('button')
      b.className = `sm-tool-btn ${isActive ? 'active' : ''}`
      b.title = title
      b.innerHTML = `${ICONS[iconKey]}<span class="sm-tool-label">${label}</span>`
      b.onclick = e => {
        if (e.currentTarget && typeof e.currentTarget.blur === 'function') e.currentTarget.blur()
        onClick(e)
      }
      container.appendChild(b)
    }

    const addSep = container => {
      const s = document.createElement('span')
      s.className = 'sm-sep'
      container.appendChild(s)
    }

    addTool(center, 'sibling', '主题', '插入同级主题 (Enter)', () => emitBus('execCommand', 'INSERT_NODE'))
    addTool(center, 'child', '子主题', '插入子主题 (Tab)', () => emitBus('execCommand', 'INSERT_CHILD_NODE'))
    addTool(center, 'relation', '关系', '插入关联线', () => emitBus('createAssociativeLine'))
    addTool(center, 'summary', '概要', '添加概要', () => emitBus('execCommand', 'ADD_GENERALIZATION'))
    addTool(center, 'frame', '外框', '添加外框', () => emitBus('execCommand', 'ADD_OUTER_FRAME'))
    addSep(center)
    addTool(center, 'note', '笔记', '节点备注', () => emitBus('showNodeNote'))
    addTool(center, 'tag', '标签', '节点标签', () => emitBus('showNodeTag'))
    addTool(center, 'image', '图片', '插入图片', () => emitBus('showNodeImage'))
    addTool(center, 'icon', '图标', '节点图标', () => toggleSidebar('nodeIconSidebar'), activeSidebar === 'nodeIconSidebar')
    addTool(center, 'formula', '公式', '插入数学公式', () => toggleSidebar('formulaSidebar'), activeSidebar === 'formulaSidebar')
    addTool(center, 'link', '链接', '超链接', () => emitBus('showNodeLink'))

    // Right: Zen, Present, Format Inspector, AI, Cloud Sync, Zero-Outbound Shield
    const right = document.createElement('div')
    right.className = 'sm-right'

    addTool(right, 'present', '演示', '演示模式', () => emitBus('enter_demonstrate'))
    addTool(right, 'frame', '专注', 'XMind 专注模式 (Esc 退出)', () => setZenMode(!state.zenMode), state.zenMode)
    addTool(right, 'format', '格式', '打开/关闭右侧格式面板 (⌘\\)', toggleFormatInspector, isFormatOpen)
    addSep(right)
    addTool(right, 'ai', 'AI', 'AI 助手', openAiModal)
    addTool(right, 'cloud', '云盘', '云盘同步（iCloud / Google Drive）', openWebDavModal)

    const shield = document.createElement('button')
    shield.className = 'sm-pill'
    shield.textContent = '0 外联'
    shield.title = '纯离线保护已开启，点击查看网络审计'
    shield.onclick = openSecurityAuditModal
    right.appendChild(shield)

    bar.append(left, center, right)
  }

  // XMind-style Mac keyboard shortcuts
  window.addEventListener('keydown', e => {
    const meta = e.metaKey || e.ctrlKey
    // Cmd+S / Cmd+Shift+S always saves immediately (even while editing a node!)
    if (meta && e.key.toLowerCase() === 's') {
      e.preventDefault()
      handleSave(Boolean(e.shiftKey))
      return
    }

    const target = e.target
    const isTyping =
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    if (isTyping) return
    if (e.key === 'Escape' && state.zenMode) {
      e.preventDefault()
      setZenMode(false)
    } else if (meta && e.key.toLowerCase() === 't') {
      e.preventDefault()
      createNewTab()
    } else if (meta && e.key.toLowerCase() === 'w' && state.tabs.length > 1) {
      e.preventDefault()
      closeTab(state.activeTabId)
    } else if (meta && e.key === '/') {
      e.preventDefault()
      if (state.mindMap && state.mindMap.renderer) {
        const active = state.mindMap.renderer.activeNodeList || []
        if (active.length === 1) {
          const curExpand = active[0].getData('expand') !== false
          state.mindMap.execCommand('SET_NODE_EXPAND', active[0], !curExpand)
        }
      }
    } else if (meta && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      emitBus('show_search')
    } else if (meta && e.key === '\\') {
      e.preventDefault()
      toggleFormatInspector()
    } else if (meta && e.key === ']') {
      e.preventDefault()
      emitBus('execCommand', 'ADD_GENERALIZATION')
    } else if (meta && e.shiftKey && e.key.toLowerCase() === 'l') {
      e.preventDefault()
      emitBus('createAssociativeLine')
    } else if (meta && e.shiftKey && e.key.toLowerCase() === 'n') {
      e.preventDefault()
      emitBus('showNodeNote')
    } else if (meta && !e.shiftKey && e.key.toLowerCase() === 'b') {
      e.preventDefault()
      emitBus('execCommand', 'ADD_OUTER_FRAME')
    } else if (meta && !e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      if (state.mindMap && state.mindMap.renderer) {
        state.mindMap.renderer.copy()
        state.mindMap.renderer.paste()
      }
    } else if (meta && e.key === '0') {
      e.preventDefault()
      if (state.mindMap && state.mindMap.view) state.mindMap.view.fit()
    } else if (meta && (e.key === '=' || e.key === '+')) {
      e.preventDefault()
      if (state.mindMap && state.mindMap.view) state.mindMap.view.enlarge()
    } else if (meta && e.key === '-') {
      e.preventDefault()
      if (state.mindMap && state.mindMap.view) state.mindMap.view.narrow()
    } else if (!meta && !e.altKey && e.code === 'Space') {
      if (state.mindMap && state.mindMap.renderer) {
        const active = state.mindMap.renderer.activeNodeList || []
        if (active.length === 1 && state.mindMap.renderer.textEdit) {
          e.preventDefault()
          state.mindMap.renderer.textEdit.show({ node: active[0] })
        }
      }
    }
  })

  // Wire window.takeOverAppMethods for wanglin2/mind-map
  window.takeOverAppMethods = {
    getMindMapData: () => state.mindMapData,
    saveMindMapData: data => {
      state.mindMapData = mergeWithExtras(data)
      if (Date.now() < suppressDirtyUntil && !state.tabs.find(t => t.id === state.activeTabId)?.saving) {
        return
      }
      markEdited()
      updateTitleAndTopbar()
      scheduleAutoSave()
    },
    getMindMapConfig: () => state.mindMapConfig,
    saveMindMapConfig: config => {
      state.mindMapConfig = config || {}
    },
    getLanguage: () => state.lang || 'zh',
    saveLanguage: lang => {
      state.lang = lang || 'zh'
      api.updateSettings({ language: state.lang })
    },
    getLocalConfig: () => state.localConfig,
    saveLocalConfig: config => {
      state.localConfig = config || {}
    }
  }

  window.addEventListener('DOMContentLoaded', async () => {
    const [initialDoc, settings] = await Promise.all([
      api.getInitialDocument(),
      api.getSettings()
    ])
    state.settings = settings
    state.lang = settings.language || 'zh'
    markProgrammaticLoad(1000)
    const initialId = `tab-${tabSeq++}`
    if (settings.darkMode) {
      state.localConfig = { ...(state.localConfig || {}), isDark: true }
      if (initialDoc.data && initialDoc.data.theme && (!initialDoc.filePath)) {
        initialDoc.data.theme.template = 'dark4'
      }
    }
    state.tabs = [
      {
        id: initialId,
        filePath: initialDoc.filePath || null,
        docName: initialDoc.name || '未命名',
        dirty: false,
        originalExtras: extractExtras(initialDoc.data),
        mindMapData: initialDoc.data
      }
    ]
    state.activeTabId = initialId
    state.filePath = initialDoc.filePath || null
    state.docName = initialDoc.name || '未命名'
    state.originalExtras = extractExtras(initialDoc.data)
    state.mindMapData = initialDoc.data

    const zenExitBtn = document.getElementById('siming-zen-exit')
    if (zenExitBtn) zenExitBtn.onclick = () => setZenMode(false)

    renderTopbar()
    renderTabbar()

    if (window.$bus) {
      window.$bus.$on('app_inited', mindMap => {
        state.mindMap = mindMap
      })
    }

    if (typeof window.initApp === 'function') {
      window.initApp()
    }

    function isInTextInput() {
      const el = document.activeElement
      return Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.isContentEditable)
      )
    }

    api.onMenuCommand((cmd, arg) => {
      if (cmd === 'edit:undo') {
        if (isInTextInput()) api.nativeEdit('undo')
        else emitBus('execCommand', 'BACK')
      } else if (cmd === 'edit:redo') {
        if (isInTextInput()) api.nativeEdit('redo')
        else emitBus('execCommand', 'FORWARD')
      } else if (cmd === 'edit:cut') {
        if (isInTextInput()) api.nativeEdit('cut')
        else if (state.mindMap && state.mindMap.renderer) state.mindMap.renderer.cut()
      } else if (cmd === 'edit:copy') {
        if (isInTextInput()) api.nativeEdit('copy')
        else if (state.mindMap && state.mindMap.renderer) state.mindMap.renderer.copy()
      } else if (cmd === 'edit:paste') {
        if (isInTextInput()) api.nativeEdit('paste')
        else if (state.mindMap && state.mindMap.renderer) state.mindMap.renderer.paste()
      } else if (cmd === 'edit:selectAll') {
        if (isInTextInput()) api.nativeEdit('selectAll')
        else emitBus('execCommand', 'SELECT_ALL')
      } else if (cmd === 'new') handleNew()
      else if (cmd === 'open') handleOpen()
      else if (cmd === 'openFilePath' && typeof arg === 'string') handleOpenPath(arg)
      else if (cmd === 'save') handleSave(false)
      else if (cmd === 'saveAs') handleSave(true)
      else if (cmd === 'openRecent') openRecentModal()
      else if (cmd === 'openHistory') openHistoryModal()
      else if (cmd === 'openAi') openAiModal()
      else if (cmd === 'openWebDav') openWebDavModal()
      else if (cmd === 'openSettings') openSettingsModal()
      else if (cmd === 'openSecurityAudit') openSecurityAuditModal()
      else if (cmd === 'import' && window.$bus) window.$bus.$emit('showImport')
      else if (cmd === 'export' && window.$bus) window.$bus.$emit('showExport')
    })
  })
})()
