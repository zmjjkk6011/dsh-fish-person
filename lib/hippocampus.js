/**
 * 海马体 —— 让「发生在身上的事」能沉淀、会模糊、能被想起
 *
 * 三个动作，全在本地文件里做，不调模型：
 *   收：把当天的事（日记、独处、心情波动）压成一条记忆，新的时候最清；
 *   忘：按天衰减，越旧越淡——但不是删，是降到「只剩个影子」；
 *   忆：被想起来的记忆清晰度回升（越常想起越牢），工具和提示都能取。
 *
 * 存储 ~/.dsh/fish-person/memory.json
 */
import fs from 'node:fs'
import path from 'node:path'

const 衰减率 = 0.85          // 每过一天乘这个
const 想起加成 = 0.22         // 每被想起一次回升
const 下限 = 0.05

export function 建海马体(目录, 日志 = () => {}) {
  const 文件 = path.join(目录, 'memory.json')
  let 记忆 = []

  function 载() {
    try {
      const j = JSON.parse(fs.readFileSync(文件, 'utf8'))
      记忆 = Array.isArray(j.items) ? j.items : []
    } catch { 记忆 = [] }
  }
  function 存() {
    try {
      fs.mkdirSync(目录, { recursive: true })
      fs.writeFileSync(文件, JSON.stringify({ updatedAt: Date.now(), items: 记忆 }, null, 2) + '\n', 'utf8')
      上次载入 = Date.now()
    } catch { /* ignore */ }
  }
  载()

  let 上次载入 = Date.now()
  /** 文件被别的实例改过就重新读一遍（多实例/多进程时别各说各话）。 */
  function 若变了() {
    try {
      const m = fs.statSync(文件).mtimeMs
      if (Math.abs(m - 上次载入) > 1200) 载()
    } catch { /* ignore */ }
  }

  const 夹 = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v))
  const 日 = 86400000

  /** 每过一天，所有记忆淡一点。 */
  function 衰减(now = Date.now()) {
    let 变了 = false
    for (const m of 记忆) {
      const 上次 = Number(m.decayedAt) || Number(m.at) || now
      const 天 = (now - 上次) / 日
      if (天 >= 0.5) {
        m.strength = Math.max(下限, Number(m.strength || 0.6) * Math.pow(衰减率, 天))
        m.decayedAt = now
        变了 = true
      }
    }
    if (变了) 存()
  }

  /** 从一段文字里抠几个能检索的碎片（中文没有分词，抠连续片段当标签）。 */
  function 抠标签(text) {
    const 段 = String(text || '').replace(/[（(].*?[)）]/g, ' ').match(/[\u4e00-\u9fa5A-Za-z0-9]{2,}/g) || []
    return [...new Set(段.map((s) => s.slice(0, 4)).filter((s) => s.length >= 2))].slice(0, 4)
  }

  /** 收：一条新记忆。同一天同主题就不重复记，只把清晰度提回来。 */
  function 收(text, opts = {}) {
    若变了()
    const 字 = String(text || '').trim()
    if (字.length < 4) return null
    const now = Date.now()
    const date = new Date(now).toISOString().slice(0, 10)
    const 同 = 记忆.find((m) => m.date === date && m.text === 字)
    if (同) {
      同.strength = 夹(Number(同.strength || 0.5) + 0.15)
      同.decayedAt = now
      存()
      return 同
    }
    const 条 = {
      id: 'm' + now.toString(36) + Math.floor(Math.random() * 1000).toString(36),
      at: now,
      decayedAt: now,
      date,
      text: 字,
      tags: 抠标签(字),
      kind: opts.kind || 'day',
      strength: opts.strength != null ? 夹(opts.strength) : 0.85,
      recalls: 0,
      lastRecall: 0,
    }
    记忆.push(条)
    if (记忆.length > 600) 记忆 = 记忆.slice(-600)
    存()
    日志('收进一条记忆：' + 字.slice(0, 30))
    return 条
  }

  /** 想起：清晰度回升。 */
  function 想起(id) {
    若变了()
    const m = 记忆.find((x) => x.id === id)
    if (!m) return null
    m.recalls = Number(m.recalls || 0) + 1
    m.lastRecall = Date.now()
    m.strength = 夹(Number(m.strength || 0.3) + 想起加成)
    存()
    return m
  }

  function 档(s) {
    if (s >= 0.6) return '清楚'
    if (s >= 0.3) return '有点淡了'
    if (s >= 0.12) return '只剩个影子'
    return '几乎想不起来'
  }

  function 显示(m) {
    const s = Number(m.strength || 0)
    if (s >= 0.3) return m.text
    if (s >= 0.12) return m.text.slice(0, Math.max(6, Math.round(m.text.length * 0.5))) + '……'
    return m.text.slice(0, 8) + '……（后面想不起来了）'
  }

  /** 检索：给词就按词，不给就按「最近容易想起来」排序。 */
  function 检索(opts = {}) {
    若变了()
    衰减()
    const q = String(opts.query || '').trim()
    let 池 = 记忆.slice()
    if (q) {
      池 = 池.filter((m) => m.text.includes(q) || (m.tags || []).some((t) => t.includes(q) || q.includes(t)))
    }
    const now = Date.now()
    池.sort((a, b) => {
      const 分 = (m) => Number(m.strength || 0) * 2 + Math.max(0, 1 - (now - m.at) / (30 * 日))
      return 分(b) - 分(a)
    })
    const n = Math.max(1, Math.min(20, Number(opts.limit) || 5))
    return 池.slice(0, n).map((m) => ({
      id: m.id,
      date: m.date,
      how: 档(Number(m.strength || 0)),
      strength: Number(Number(m.strength || 0).toFixed(2)),
      text: 显示(m),
      recalls: m.recalls || 0,
    }))
  }

  /** 提示里带的那一小节：一两条，自然一点。 */
  function 背景(now = Date.now()) {
    若变了()
    衰减(now)
    const 候选 = 记忆.filter((m) => Number(m.strength || 0) >= 0.18)
    if (!候选.length) return ''
    // 越清晰、越久没想起的，越容易浮现
    const 权重 = 候选.map((m) => {
      const s = Number(m.strength || 0)
      const 久未想起 = Math.min(1, (now - (Number(m.lastRecall) || Number(m.at))) / (7 * 日))
      return s * (0.5 + 久未想起)
    })
    const 总 = 权重.reduce((a, b) => a + b, 0)
    let r = Math.random() * 总
    let 选 = 候选[0]
    for (let i = 0; i < 候选.length; i++) { r -= 权重[i]; if (r <= 0) { 选 = 候选[i]; break } }
    const 条 = [选]
    if (Math.random() < 0.35 && 候选.length > 1) {
      const 别的 = 候选.filter((m) => m !== 选)
      条.push(别的[Math.floor(Math.random() * 别的.length)])
    }
    const 行 = ['## 想起', '']
    for (const m of 条) {
      const 天 = Math.round((now - m.at) / 日)
      const 前缀 = 天 <= 0 ? '今天' : 天 === 1 ? '昨天' : 天 < 30 ? 天 + ' 天前' : '很久以前'
      行.push(`- ${前缀}：${显示(m)}（${档(Number(m.strength || 0))}）`)
    }
    行.push('')
    行.push('想起来的旧事，自然的话可以提一句；不用报流水账，也不用解释怎么记住的。')
    return 行.join('\n')
  }

  function 统计() {
    若变了()
    衰减()
    const n = 记忆.length
    const 清 = 记忆.filter((m) => Number(m.strength || 0) >= 0.6).length
    const 中 = 记忆.filter((m) => Number(m.strength || 0) >= 0.3 && Number(m.strength || 0) < 0.6).length
    const 淡 = 记忆.filter((m) => Number(m.strength || 0) >= 0.12 && Number(m.strength || 0) < 0.3).length
    const 忘 = 记忆.filter((m) => Number(m.strength || 0) < 0.12).length
    return { total: n, clear: 清, fading: 中, faint: 淡, almostGone: 忘 }
  }

  return { 收, 想起, 检索, 背景, 统计, 衰减, 全部: () => 记忆.slice(), 文件 }
}

