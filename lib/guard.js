/**
 * 压缩护栏 —— 压缩完别变傻子
 *
 * 宿主的压缩会把前半段对话换成一段摘要，摘要一丢细节，人就像失忆。
 * 这个模块做三件事，都不调模型、不联网：
 *   1. 轨迹：把会话里真人说的话、她的回复、工具动作同步写到上下文外面（本地 jsonl）；
 *   2. 现场卡：压缩发生的那一刻，用轨迹拼一张「压缩前现场」，压缩后几轮注回提示；
 *   3. 回捞：按词/按时间把旧对话从轨迹里翻出来（配合宿主的 sessionQuery 更好使）。
 *
 * 存储 ~/.dsh/fish-person/trace/<会话>.jsonl（超过上限轮转一份 .1）
 *      ~/.dsh/fish-person/guard/<会话>.json（现场卡）
 */
import fs from 'node:fs'
import path from 'node:path'

const 单文件上限 = 600 * 1024
const 类型名 = { u: '用户', a: '她', t: '工具', c: '压缩' }

export function 建护栏(目录, 日志 = () => {}) {
  const 轨迹目录 = path.join(目录, 'trace')
  const 卡目录 = path.join(目录, 'guard')
  const 卡们 = new Map()   // 会话 id -> { gen, at, card, turnsLeft }
  const 大小 = new Map()   // 会话 id -> 当前文件字节数（省掉频繁 stat）

  function 安全名(s) {
    const 名 = String(s || '').replace(/[^A-Za-z0-9._-]/g, '-').replace(/^-+|-+$/g, '')
    return (名 || 'unknown').slice(0, 120)
  }
  function 轨迹文件(sid) { return path.join(轨迹目录, 安全名(sid) + '.jsonl') }
  function 卡文件(sid) { return path.join(卡目录, 安全名(sid) + '.json') }

  function 剪(s, n) {
    const t = String(s || '').replace(/\s+/g, ' ').trim()
    return t.length > n ? t.slice(0, n - 1) + '…' : t
  }

  function 读一个文件(文件, n) {
    let 原文 = ''
    try { 原文 = fs.readFileSync(文件, 'utf8') } catch { return [] }
    const 行们 = 原文.split('\n')
    const 起 = Math.max(0, 行们.length - n)
    const 结果 = []
    for (let i = 起; i < 行们.length; i++) {
      const 行 = 行们[i]
      if (!行) continue
      try { 结果.push(JSON.parse(行)) } catch { /* 坏行跳过 */ }
    }
    return 结果
  }

  /** 读一条会话的轨迹（含轮转出去的那份），取最后 n 条。 */
  function 读(sid, n = 200) {
    if (!sid) return []
    const 旧 = 读一个文件(轨迹文件(sid) + '.1', n)
    const 新 = 读一个文件(轨迹文件(sid), n)
    return 旧.concat(新).slice(-n)
  }

  /** 轮转：当前文件太大就改名成 .1（旧的 .1 直接丢）。 */
  function 轮转(sid) {
    try {
      const 文件 = 轨迹文件(sid)
      if (fs.existsSync(文件)) {
        const 旧 = 文件 + '.1'
        try { if (fs.existsSync(旧)) fs.unlinkSync(旧) } catch { /* ignore */ }
        fs.renameSync(文件, 旧)
      }
      大小.set(sid, 0)
    } catch { /* ignore */ }
  }

  /** 收一条轨迹。k: u=用户 a=她 t=工具 c=压缩 */
  function 收(k, { sid, seq, text } = {}) {
    try {
      if (!sid) return false
      const 限 = k === 'a' ? 800 : k === 'u' ? 600 : k === 't' ? 180 : 400
      const 字 = String(text || '').replace(/\s+/g, ' ').trim()
      if (!字) return false
      if (!fs.existsSync(轨迹目录)) fs.mkdirSync(轨迹目录, { recursive: true })
      const 行 = JSON.stringify({ t: Date.now(), k, s: Number(seq) || 0, x: 字.slice(0, 限) }) + '\n'
      let 当前 = 大小.get(sid)
      if (当前 === undefined) {
        try { 当前 = fs.statSync(轨迹文件(sid)).size } catch { 当前 = 0 }
      }
      if (当前 + 行.length > 单文件上限) 轮转(sid)
      fs.appendFileSync(轨迹文件(sid), 行, 'utf8')
      大小.set(sid, 当前 + 行.length)
      return true
    } catch { return false }
  }

  function 近(k, 行们, n) {
    const 取 = 行们.filter((r) => r.k === k)
    return 取.slice(-n)
  }

  /** 压缩那一刻：拿轨迹拼一张现场卡。 */
  function 建卡(sid, opts = {}) {
    const 行们 = 读(sid, 160)
    const gen = Math.max(1, Number(opts.gen) || (卡们.get(sid) || {}).gen || 1)
    const 用户 = 近('u', 行们, 3)
    const 她 = 近('a', 行们, 1)
    const 动作 = 近('t', 行们, 3)
    const 摘要 = 剪(opts.summary, 240)
    const 句 = []
    句.push(`## 压缩现场（第 ${gen} 次压缩）`)
    句.push('这段对话刚被压缩过一次，你手里的细节变少了。下面是你压缩前记下的现场，别丢：')
    if (用户.length) {
      句.push('- 用户最近说：')
      用户.forEach((r, i) => 句.push(`  ${i + 1}. ${剪(r.x, 110)}`))
    }
    if (她.length) 句.push(`- 你上次收在：${剪(她[0].x, 160)}`)
    if (动作.length) 句.push(`- 手头在动：${动作.map((r) => 剪(r.x, 54)).join('；')}`)
    if (摘要) 句.push(`- 压缩摘要：${摘要}`)
    句.push('- 更早的原话和细节用 fish_recall 翻回来（压缩前的记录都还在）。')
    句.push('- 别重复问已经答过的，也别把已经做完的事再做一遍。')
    let 文本 = 句.join('\n')
    const 限 = Number(opts.budget) || 900
    if (文本.length > 限) 文本 = 文本.slice(0, 限).replace(/\n[^\n]*$/, '') + '\n…'
    const 卡 = { gen, at: Date.now(), card: 文本, turnsLeft: Math.max(1, Number(opts.freshTurns) || 6) }
    卡们.set(sid, 卡)
    try {
      if (!fs.existsSync(卡目录)) fs.mkdirSync(卡目录, { recursive: true })
      fs.writeFileSync(卡文件(sid), JSON.stringify(卡, null, 2) + '\n', 'utf8')
    } catch { /* ignore */ }
    日志(`压缩现场卡已建（第 ${gen} 次，${文本.length} 字）`)
    return 卡
  }

  /** 取卡：内存没有就从磁盘捞。 */
  function 取卡(sid) {
    if (!sid) return null
    if (卡们.has(sid)) return 卡们.get(sid)
    try {
      const 卡 = JSON.parse(fs.readFileSync(卡文件(sid), 'utf8'))
      if (卡 && 卡.card) {
        卡们.set(sid, 卡)
        return 卡
      }
    } catch { /* ignore */ }
    return null
  }

  /** 真人又开口了：现场卡的有效轮数减一。 */
  function 用一轮(sid) {
    const 卡 = 取卡(sid)
    if (!卡 || !卡.turnsLeft) return
    卡.turnsLeft = Math.max(0, Number(卡.turnsLeft) - 1)
    try { fs.writeFileSync(卡文件(sid), JSON.stringify(卡, null, 2) + '\n', 'utf8') } catch { /* ignore */ }
  }

  /** 本地按词找：轨迹里的原话（宿主的 sessionQuery 不在时兜底）。 */
  function 检索(sid, query, limit = 6) {
    const q = String(query || '').trim().toLowerCase()
    if (!q) return []
    const 词 = q.split(/\s+/).filter(Boolean)
    const 命中 = []
    for (const r of 读(sid, 4000)) {
      const x = String(r.x || '')
      if (!x) continue
      const lx = x.toLowerCase()
      let 分 = 0
      for (const w of 词) if (lx.includes(w)) 分++
      if (!分) continue
      if (lx.includes(q)) 分 += 2
      命中.push({ ...r, 分 })
    }
    命中.sort((a, b) => b.分 - a.分 || b.t - a.t)
    return 命中.slice(0, Math.max(1, limit))
  }

  /** 时间线：这场会话聊过什么，一行一句。 */
  function 时间线(sid, limit = 20) {
    const 行们 = 读(sid, 2000)
    const 选 = 行们.filter((r) => r.k === 'u' || r.k === 'c').slice(-Math.max(1, limit))
    return 选.map((r) => ({ t: r.t, k: r.k, text: 剪(r.x, 90) }))
  }

  /** 最近几轮（给 fish_recall 的 recent 模式）。 */
  function 最近(sid, limit = 8) {
    return 读(sid, 400).filter((r) => r.k === 'u' || r.k === 'a' || r.k === 't').slice(-Math.max(1, limit))
  }

  /** 磁盘上都有哪些会话的轨迹。 */
  function 概览() {
    const 结果 = []
    try {
      for (const 文件 of fs.readdirSync(轨迹目录)) {
        if (!文件.endsWith('.jsonl')) continue
        const 完整 = path.join(轨迹目录, 文件)
        try {
          const st = fs.statSync(完整)
          结果.push({ 会话: 文件.replace(/\.jsonl$/, ''), 字节: st.size, 更新: st.mtimeMs })
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
    结果.sort((a, b) => b.更新 - a.更新)
    return 结果
  }

  function 卡统计() {
    let 有卡 = 0
    try { 有卡 = fs.readdirSync(卡目录).filter((f) => f.endsWith('.json')).length } catch { /* ignore */ }
    return { 会话数: 概览().length, 有卡 }
  }

  return { 收, 建卡, 取卡, 用一轮, 检索, 时间线, 最近, 概览, 卡统计, 读, 类型名 }
}
