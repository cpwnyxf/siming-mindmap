import { app } from 'electron'
import { execFile } from 'node:child_process'
import path from 'node:path'
import { getAiApiKey, getSettings } from './settingsService'
import { recordAuthorizedMainCall } from './securityGuard'

export type AiAction = 'generate' | 'expand' | 'organize'

export interface AiNodeDraft {
  text: string
  children?: AiNodeDraft[]
}

export interface AiRequestInput {
  action: AiAction
  prompt: string
  contextText?: string
}

export interface AiPreviewResult {
  ok: boolean
  action: AiAction
  submittedSummary: string
  tree?: AiNodeDraft
  rawText?: string
  error?: string
}

function normalizeEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '')
  if (trimmed.endsWith('/chat/completions')) return trimmed
  if (trimmed.endsWith('/v1')) return `${trimmed}/chat/completions`
  return `${trimmed}/v1/chat/completions`
}

function buildSystemPrompt(action: AiAction): string {
  if (action === 'generate') {
    return '你是思维导图结构设计助手。请严格输出纯 JSON 对象，格式为 {"text":"中心主题","children":[{"text":"一级分支","children":[{"text":"二级节点"}]}]}。不要输出任何解释或 Markdown 代码块。'
  }
  if (action === 'expand') {
    return '你是思维导图续写助手。根据给定节点上下文，为其补充 3 到 6 个高质量子分支（可带二级子节点）。请严格输出纯 JSON 对象：{"text":"当前节点","children":[{"text":"新分支","children":[]}]}。不要输出任何解释或 Markdown 代码块。'
  }
  return '你是思维导图整理助手。请对给定的分支内容去重、归类、精炼措辞并优化层级。严格输出纯 JSON 对象：{"text":"整理后主题","children":[{"text":"分类","children":[{"text":"要点"}]}]}。不要输出任何解释或 Markdown 代码块。'
}

function extractJsonObject(raw: string): AiNodeDraft | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  const tryParse = (s: string): AiNodeDraft | null => {
    try {
      const obj = JSON.parse(s)
      if (obj && typeof obj === 'object' && typeof obj.text === 'string') {
        return normalizeTree(obj)
      }
      return null
    } catch {
      return null
    }
  }
  const direct = tryParse(cleaned)
  if (direct) return direct
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start !== -1 && end > start) {
    return tryParse(cleaned.slice(start, end + 1))
  }
  return null
}

function normalizeTree(node: Record<string, unknown>): AiNodeDraft {
  const text = typeof node.text === 'string' && node.text.trim() ? node.text.trim() : '未命名节点'
  const rawChildren = Array.isArray(node.children) ? node.children : []
  const children = rawChildren
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map(normalizeTree)
  return children.length > 0 ? { text, children } : { text }
}

function runCodex(prompt: string, model: string): Promise<string> {
  const home = app.getPath('home')
  const temp = app.getPath('temp')
  const codex = path.join(home, '.local', 'bin', 'codex')
  const args = [
    '--ask-for-approval', 'never',
    'exec', '--ignore-user-config', '--ignore-rules', '--ephemeral',
    '--skip-git-repo-check', '--sandbox', 'read-only', '--model', model,
    '-c', 'forced_login_method="chatgpt"',
    '-c', 'web_search="disabled"',
    '-c', 'project_doc_max_bytes=0',
    '--disable', 'apps', '--disable', 'plugins', '--disable', 'hooks',
    '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'multi_agent',
    '--disable', 'image_generation', '--disable', 'view_image',
    '--color', 'never', '-'
  ]

  return new Promise((resolve, reject) => {
    const child = execFile(codex, args, {
      cwd: temp,
      env: { HOME: home, TMPDIR: temp, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
      timeout: 90000,
      maxBuffer: 4 * 1024 * 1024
    }, (error, stdout, stderr) => {
      if (!error) {
        resolve(stdout.trim())
      } else if (error.code === 'ENOENT' || error.code === 'EACCES') {
        reject(new Error('找不到可运行的 Codex CLI，请检查 ~/.local/bin/codex。'))
      } else if (error.killed) {
        reject(new Error('ChatGPT 请求超时，请重试。'))
      } else if (/not logged in|not authenticated|unauthorized|\b401\b|codex login|access token.*expired/i.test(stderr)) {
        reject(new Error('ChatGPT 登录不可用，请运行 codex login 重新登录后重试。'))
      } else {
        reject(new Error('Codex 未能完成 ChatGPT 请求，请稍后重试。'))
      }
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(prompt)
  })
}

export async function runAiPreview(input: AiRequestInput): Promise<AiPreviewResult> {
  const settings = getSettings().ai
  const submittedSummary = input.contextText
    ? `指令：${input.prompt}\n上下文：\n${input.contextText}`
    : `指令：${input.prompt}`

  if (!settings.enabled) {
    return {
      ok: false,
      action: input.action,
      submittedSummary,
      error: 'AI 功能当前已关闭，请先在「AI 设置」中启用并配置服务。'
    }
  }
  if (settings.provider === 'codex') {
    recordAuthorizedMainCall('ai', 'https://chatgpt.com')
    const result = { action: input.action, submittedSummary }
    try {
      const rawText = await runCodex(
        `${buildSystemPrompt(input.action)}\n\n以下是用户的指令与上下文：\n${submittedSummary}`,
        settings.codexModel
      )
      const tree = extractJsonObject(rawText)
      if (tree) return { ...result, ok: true, tree, rawText }
      return { ...result, ok: false, rawText, error: '模型返回的内容无法转换为导图，请重试。' }
    } catch (err) {
      return { ...result, ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }
  if (!settings.baseUrl || !settings.model) {
    return {
      ok: false,
      action: input.action,
      submittedSummary,
      error: '请先填写兼容 OpenAI 的接口地址与模型名称。'
    }
  }
  const apiKey = getAiApiKey()
  if (!apiKey) {
    return {
      ok: false,
      action: input.action,
      submittedSummary,
      error: '未找到已保存的 API Key（macOS 钥匙串），请先在「AI 设置」中填写。'
    }
  }

  let endpoint: string
  try {
    endpoint = normalizeEndpoint(settings.baseUrl)
    const parsed = new URL(endpoint)
    const isLocal =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]'
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
      throw new Error('远程 AI 接口必须使用 HTTPS（仅本机 localhost 允许 HTTP）')
    }
  } catch (err) {
    return {
      ok: false,
      action: input.action,
      submittedSummary,
      error: `接口地址无效：${err instanceof Error ? err.message : String(err)}`
    }
  }

  recordAuthorizedMainCall('ai', endpoint)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 45000)
  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: settings.model,
        temperature: 0.4,
        messages: [
          { role: 'system', content: buildSystemPrompt(input.action) },
          { role: 'user', content: submittedSummary }
        ]
      }),
      signal: controller.signal
    })
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '')
      return {
        ok: false,
        action: input.action,
        submittedSummary,
        error: `AI 接口返回 HTTP ${resp.status}：${errText.slice(0, 300)}`
      }
    }
    const json = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const rawText = json?.choices?.[0]?.message?.content || ''
    const tree = extractJsonObject(rawText)
    if (!tree) {
      return {
        ok: false,
        action: input.action,
        submittedSummary,
        rawText,
        error: '模型返回内容无法解析为思维导图树结构，请重试或更换模型。'
      }
    }
    return {
      ok: true,
      action: input.action,
      submittedSummary,
      tree,
      rawText
    }
  } catch (err) {
    return {
      ok: false,
      action: input.action,
      submittedSummary,
      error: `调用 AI 失败：${err instanceof Error ? err.message : String(err)}`
    }
  } finally {
    clearTimeout(timer)
  }
}
