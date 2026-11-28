import { Line, Rect, Text } from '@svgdotjs/svg.js'
import {
  getStrWithBrFromHtml,
  focusInput,
  selectAllInput
} from '../../utils/index'

const ASSOCIATIVE_LINE_TEXT_EDIT_WRAP = 'associative-line-text-edit-warp'

// 创建文字节点
function createText(data) {
  let g = this.associativeLineDraw.group()
  const setActive = () => {
    if (
      !this.activeLine ||
      this.activeLine[3] !== data.node ||
      this.activeLine[4] !== data.toNode
    ) {
      this.setActiveLine({
        ...data,
        text: g
      })
    }
  }
  g.click(e => {
    e.stopPropagation()
    setActive()
  })
  g.on('dblclick', e => {
    e.stopPropagation()
    setActive()
    if (!this.activeLine) return
    this.showEditTextBox(g)
  })
  return g
}

//  显示文本编辑框
function showEditTextBox(g) {
  this.mindMap.emit('before_show_text_edit')
  // 注册回车快捷键
  this.mindMap.keyCommand.addShortcut('Enter', () => {
    this.hideEditTextBox()
  })
  // 输入框元素没有创建过，则先创建
  if (!this.textEditNode) {
    this.textEditNode = document.createElement('div')
    this.textEditNode.className = ASSOCIATIVE_LINE_TEXT_EDIT_WRAP
    this.textEditNode.style.cssText = `position:fixed;box-sizing:border-box;border-radius:6px;padding:4px 8px;margin-left:-8px;margin-top:-4px;outline:none;word-break:break-word;max-width:220px;`
    this.textEditNode.setAttribute('contenteditable', true)
    this.textEditNode.addEventListener('keyup', e => {
      e.stopPropagation()
    })
    this.textEditNode.addEventListener('click', e => {
      e.stopPropagation()
    })
    const targetNode = this.mindMap.opt.customInnerElsAppendTo || document.body
    targetNode.appendChild(this.textEditNode)
  }
  const isDarkUi = document.body.classList.contains('isDark')
  this.textEditNode.style.backgroundColor = isDarkUi ? '#262b31' : '#ffffff'
  this.textEditNode.style.color = isDarkUi ? '#f1f5f9' : '#1e293b'
  this.textEditNode.style.border = isDarkUi ? '1px solid #475569' : '1px solid #cbd5e1'
  this.textEditNode.style.boxShadow = isDarkUi
    ? '0 6px 20px rgba(0,0,0,0.45)'
    : '0 6px 20px rgba(15,23,42,0.16)'
  let [, , , node, toNode] = this.activeLine
  let {
    associativeLineTextFontSize,
    associativeLineTextFontFamily,
    associativeLineTextLineHeight
  } = this.getStyleConfig(node, toNode)
  let { defaultAssociativeLineText, nodeTextEditZIndex } = this.mindMap.opt
  let scale = this.mindMap.view.scale
  let text = this.getText(node, toNode)
  let textLines = (text || defaultAssociativeLineText).split(/\n/gim)
  this.textEditNode.style.fontFamily = associativeLineTextFontFamily
  this.textEditNode.style.fontSize = associativeLineTextFontSize * scale + 'px'
  this.textEditNode.style.lineHeight =
    textLines.length > 1 ? associativeLineTextLineHeight : 'normal'
  this.textEditNode.style.zIndex = nodeTextEditZIndex
  this.textEditNode.innerHTML = textLines.join('<br>')
  this.textEditNode.style.display = 'block'
  this.updateTextEditBoxPos(g)
  this.setIsShowTextEdit(true)
  // 如果是默认文本要全选输入框
  if (text === '' || text === defaultAssociativeLineText) {
    selectAllInput(this.textEditNode)
  } else {
    // 否则聚焦即可
    focusInput(this.textEditNode)
  }
}

// 设置文本编辑框是否处于显示状态
function setIsShowTextEdit(val) {
  this.showTextEdit = val
  if (val) {
    this.mindMap.keyCommand.stopCheckInSvg()
  } else {
    this.mindMap.keyCommand.recoveryCheckInSvg()
  }
}

// 删除文本编辑框元素
function removeTextEditEl() {
  if (!this.textEditNode) return
  const targetNode = this.mindMap.opt.customInnerElsAppendTo || document.body
  targetNode.removeChild(this.textEditNode)
}

// 处理画布缩放
function onScale() {
  this.hideEditTextBox()
}

// 更新文本编辑框位置
function updateTextEditBoxPos(g) {
  let rect = g.node.getBoundingClientRect()
  if (this.textEditNode) {
    this.textEditNode.style.minWidth = `${rect.width + 10}px`
    this.textEditNode.style.minHeight = `${rect.height + 6}px`
    this.textEditNode.style.left = `${rect.left}px`
    this.textEditNode.style.top = `${rect.top}px`
  }
}

//  隐藏文本编辑框
function hideEditTextBox() {
  if (!this.showTextEdit) {
    return
  }
  let [path, , text, node, toNode] = this.activeLine
  let str = getStrWithBrFromHtml(this.textEditNode.innerHTML)
  // 如果是默认文本，那么不保存
  let isDefaultText = str === this.mindMap.opt.defaultAssociativeLineText
  str = isDefaultText ? '' : str
  this.mindMap.execCommand('SET_NODE_DATA', node, {
    associativeLineText: {
      ...(node.getData('associativeLineText') || {}),
      [toNode.getData('uid')]: str
    }
  })
  this.textEditNode.style.display = 'none'
  this.textEditNode.innerHTML = ''
  this.setIsShowTextEdit(false)
  this.renderText(str, path, text, node, toNode)
  this.mindMap.emit('hide_text_edit')
}

// 获取某根关联线的文字
function getText(node, toNode) {
  let obj = node.getData('associativeLineText')
  if (!obj) {
    return ''
  }
  return obj[toNode.getData('uid')] || ''
}

// 渲染关联线文字（带 XMind 风格高对比度胶囊底色 + 自动换行）
function renderText(str, path, text, node, toNode) {
  if (!str) return
  let { associativeLineTextFontSize, associativeLineTextLineHeight } =
    this.getStyleConfig(node, toNode)
  text.clear()
  // 按约 16 个中文字符宽度自动折行，防止单行过长遮挡周围节点
  const maxCharsPerLine = 16
  const rawLines = str.replace(/\n$/g, '').split(/\n/gim)
  const textArr = []
  rawLines.forEach(line => {
    if (!line || line.length <= maxCharsPerLine) {
      textArr.push(line)
      return
    }
    for (let i = 0; i < line.length; i += maxCharsPerLine) {
      textArr.push(line.slice(i, i + maxCharsPerLine))
    }
  })
  const textNodes = []
  textArr.forEach((item, index) => {
    if (item === '') {
      item = '\uFEFF'
    }
    let textNode = new Text().text(item)
    textNode.y(
      associativeLineTextFontSize * associativeLineTextLineHeight * index
    )
    this.styleText(textNode, node, toNode)
    text.add(textNode)
    textNodes.push(textNode)
  })
  // 在文字背后加一层圆角胶囊背景，避免暗色背景看不清或与连线/节点文字打架
  const box = text.bbox()
  if (box.width > 0 && box.height > 0) {
    const isDarkUi = document.body.classList.contains('isDark')
    const padX = 7
    const padY = 4
    const bgRect = new Rect()
      .size(box.width + padX * 2, box.height + padY * 2)
      .radius(5)
      .move(box.x - padX, box.y - padY)
      .fill(isDarkUi ? 'rgba(30, 35, 42, 0.94)' : 'rgba(255, 255, 255, 0.94)')
      .stroke({
        color: isDarkUi ? 'rgba(148, 163, 184, 0.35)' : 'rgba(15, 23, 42, 0.14)',
        width: 1
      })
    text.add(bgRect)
    bgRect.back()
  }
  this.updateTextPos(path, text)
}

// 给文本设置样式（暗色模式下自动提亮低对比度深灰文字）
function styleText(textNode, node, toNode) {
  let {
    associativeLineTextColor,
    associativeLineTextFontSize,
    associativeLineTextFontFamily
  } = this.getStyleConfig(node, toNode)
  const isDarkUi = document.body.classList.contains('isDark')
  let finalColor = associativeLineTextColor
  if (
    isDarkUi &&
    (!finalColor ||
      /rgb\(\s*(?:[0-9]|[1-8][0-9]|9[0-9]|1[01][0-9])\s*,/i.test(finalColor) ||
      /^#(?:0|1|2|3|4|5)/i.test(finalColor))
  ) {
    finalColor = '#e2e8f0'
  }
  textNode
    .fill({
      color: finalColor
    })
    .css({
      'font-family': associativeLineTextFontFamily,
      'font-size': associativeLineTextFontSize + 'px'
    })
}

// 收集画布中所有可见节点的包围盒，用于关联线标签自动避让
function collectNodeRects(mindMap) {
  const rects = []
  if (!mindMap || !mindMap.renderer || !mindMap.renderer.root) return rects
  const walk = node => {
    if (!node) return
    if (typeof node.left === 'number' && typeof node.top === 'number' && node.width > 0 && node.height > 0) {
      rects.push({
        left: node.left - 6,
        top: node.top - 4,
        right: node.left + node.width + 6,
        bottom: node.top + node.height + 4
      })
    }
    if (node.getData && node.getData('expand') === false) return
    if (Array.isArray(node.children)) {
      node.children.forEach(walk)
    }
  }
  walk(mindMap.renderer.root)
  return rects
}

function calcOverlapArea(x, y, w, h, rects) {
  const r = x + w
  const b = y + h
  let total = 0
  for (let i = 0; i < rects.length; i++) {
    const n = rects[i]
    const ox = Math.min(r, n.right) - Math.max(x, n.left)
    if (ox <= 0) continue
    const oy = Math.min(b, n.bottom) - Math.max(y, n.top)
    if (oy <= 0) continue
    total += ox * oy
  }
  return total
}

// 更新关联线文字位置（带实时节点碰撞检测：若遮挡周围节点，自动寻找最近空白处并用虚线牵引）
function updateTextPos(path, text) {
  let pathLength = path.length()
  let centerPoint = path.pointAt(pathLength / 2)
  // 清除旧的牵引虚线
  const oldLeader = text.remember('leaderLine')
  if (oldLeader) {
    oldLeader.remove()
    text.forget('leaderLine')
  }
  let { width: textWidth, height: textHeight } = text.bbox()
  let bestX = centerPoint.x - textWidth / 2
  let bestY = centerPoint.y - textHeight / 2

  const nodeRects = collectNodeRects(this.mindMap)
  if (nodeRects.length > 0 && textWidth > 0 && textHeight > 0) {
    let bestOverlap = calcOverlapArea(bestX, bestY, textWidth, textHeight, nodeRects)
    if (bestOverlap > 0) {
      let bestScore = bestOverlap * 100
      const radii = [40, 80, 125, 175, 230, 290, 360]
      const dirs = [
        [0, -1], [0, 1], [-1, 0], [1, 0],
        [-0.85, -0.52], [-0.85, 0.52], [0.85, -0.52], [0.85, 0.52],
        [-0.52, -0.85], [-0.52, 0.85], [0.52, -0.85], [0.52, 0.85]
      ]
      let foundZero = false
      for (const rad of radii) {
        for (const [dx, dy] of dirs) {
          const cx = centerPoint.x + dx * rad - textWidth / 2
          const cy = centerPoint.y + dy * rad - textHeight / 2
          const ov = calcOverlapArea(cx, cy, textWidth, textHeight, nodeRects)
          const score = ov * 100 + rad * 0.5
          if (score < bestScore) {
            bestScore = score
            bestOverlap = ov
            bestX = cx
            bestY = cy
          }
          if (ov === 0) {
            foundZero = true
            break
          }
        }
        if (foundZero) break
      }
    }
  }

  text.x(bestX)
  text.y(bestY)

  // 如果标签为了避让节点发生了明显偏移，画一条细虚线牵引回曲线中点
  const labelCx = bestX + textWidth / 2
  const labelCy = bestY + textHeight / 2
  const shiftDist = Math.hypot(labelCx - centerPoint.x, labelCy - centerPoint.y)
  if (shiftDist > 24 && this.associativeLineDraw) {
    const isDarkUi = document.body.classList.contains('isDark')
    const leader = new Line()
      .plot(centerPoint.x, centerPoint.y, labelCx, labelCy)
      .stroke({
        color: isDarkUi ? 'rgba(96, 165, 250, 0.55)' : 'rgba(37, 99, 235, 0.45)',
        width: 1.2,
        dasharray: '3,3'
      })
    this.associativeLineDraw.add(leader)
    leader.back()
    text.remember('leaderLine', leader)
  }
}

export default {
  getText,
  createText,
  styleText,
  onScale,
  showEditTextBox,
  setIsShowTextEdit,
  removeTextEditEl,
  hideEditTextBox,
  updateTextEditBoxPos,
  renderText,
  updateTextPos
}
