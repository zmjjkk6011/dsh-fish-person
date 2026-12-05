/**
 * 长期记忆 —— 让「他是谁、他喜欢什么、答应过什么」不随上下文一起消失
 *
 * 和日记/海马体的分工：
 *   日记：按天记流水；
 *   海马体：流水压成的记忆，会淡、能被想起；
 *   这里：**事实**。不衰减，跨会话、跨上下文都在，每次新会话都带一份摘要。
 *
 * 存储 ~/.dsh/fish-person/longterm.json
 */
import fs from 'node:fs'
import path from 'node:path'

const 上限 = 300
const 摘要预算 = 560

const 模式们 = [
  { kind: '称呼', w: 1.0, re: /我(?:叫|是|名字叫|姓)([\u4e00-\u9fa5A-Za-z0-9]{1,12})/ },
  { kind: '喜欢', w: 0.95, re: /我(?:很|超|最|特别|挺|蛮|比较|真的)?(?:喜欢|爱|超爱|最喜欢)([^。！？!?\n]{1,24})/ },
  { kind: '讨厌', w: 0.9, re: /我(?:不喜欢|讨厌|受不了|烦)([^。！？!?\n]{1,24})/ },
  { kind: '约定', w: 1.0, re: /(?:记住|别忘了|记一下|划重点|说好了)[：:，, ]?([^。！？!?\n]{2,40})/ },
  { kind: '习惯', w: 0.7, re: /我(?:一般|通常|习惯|每天|每天都会)([^。！？!?\n]{2,30})/ },
  { kind: '承诺', w: 0.85, re: /(?:以后|下次)(?:我)?([^。！？!?\n]{2,30})/ },
  { kind: '身份', w: 0.8, re: /我(?:在|做)([^。！？!?\n]{1,20})(?:工作|上班|上学|读)/ },
]

export function 建长期(目录, 日志 = () => {}) {
  const 文件 = path.join(目录, 'longterm.json')
  let 条 = []
  let 上次载入 = Date.now()

  function 载() {
    try {
      const j = JSON.parse(fs.readFileSync(文件, 'utf8'))
      条 = Array.isArray(j.items) ? j.items : []
    } catch { 条 = [] }
  }
  function 存() {
    try {
      fs.mkdirSync(目录, { recursive: true })
      fs.writeFileSync(文件, JSON.stringify({ updatedAt: Date.now(), items: 条 }, null, 2) + '\n', 'utf8')
      上次载入 = Date.now()
    } catch { /* ignore */ }
  }
  function 若变了() {
    try {
      const m = fs.statSync(文件).mtimeMs
      if (Math.abs(m - 上次载入) > 1200) 载()
    } catch { /* ignore */ }
  }
  载()

  function 收(text, kind = '事实', w = 0.8) {
    const 字 = String(text || '').replace(/\s+/g, ' ').trim()
    if (字.length < 2 || 字.length > 60) return null
    if (条.some((x) => x.text === 字)) return null
    条.push({ id: 'L' + Date.now().toString(36) + Math.floor(Math.random() * 900 + 100).toString(36), at: Date.now(), kind, text: 字, weight: Math.max(0.2, Math.min(1, w)), hits: 0 })
    if (条.length > 上限) 条 = 条.slice(-上限)
    存()
    日志('记住一条(' + kind + ')：' + 字)
    return 字
  }

  /** 从一句真人说的话里抓事实；返回抓到的条数。 */
  function 抓(原句) {
    若变了()
    const s = String(原句 || '').replace(/\s+/g, ' ').trim()
    if (!s || s.length > 300) return 0
    let n = 0
    for (const { kind, w, re } of 模式们) {
      const m = s.match(re)
      if (!m) continue
      const 值 = String(m[1] || '').trim()
      if (值.length < 2) continue
      if (收(值, kind, w)) n++
    }
    return n
  }

  function 检索(opts = {}) {
    若变了()
    const q = String(opts.query || '').trim()
    let 池 = 条.slice()
    if (q) 池 = 池.filter((x) => x.text.includes(q) || x.kind.includes(q))
    池.sort((a, b) => (b.weight - a.weight) || (b.at - a.at))
    const n = Math.max(1, Math.min(20, Number(opts.limit) || 6))
    return 池.slice(0, n).map((x) => ({ id: x.id, kind: x.kind, text: x.text, weight: Number(Number(x.weight).toFixed(2)), date: new Date(x.at).toISOString().slice(0, 10) }))
  }

  function 忘(id) {
    const 前 = 条.length
    条 = 条.filter((x) => x.id !== id)
    存()
    return 条.length < 前
  }

  function 统计() {
    若变了()
    const by = {}
    for (const x of 条) by[x.kind] = (by[x.kind] || 0) + 1
    return { total: 条.length, by }
  }

  /** 给每轮提示用的摘要：按重要度排，压进预算里。 */
  function 摘要(limit = 8) {
    若变了()
    if (!条.length) return ''
    const 池 = 条.slice().sort((a, b) => (b.weight - a.weight) || (b.at - a.at))
    const 行 = []
    let 用 = 0
    for (const x of 池) {
      const l = `- ${x.kind}：${x.text}`
      if (用 + l.length > 摘要预算) break
      行.push(l)
      用 += l.length
      if (行.length >= limit) break
    }
    return ['## 你记着的事', '', ...行, '', '这些是事实，不是台词。聊到就用，别主动背、别解释怎么记住的。'].join('\n')
  }

  return { 收, 抓, 检索, 忘, 统计, 摘要, 全部: () => 条.slice(), 文件 }
}
