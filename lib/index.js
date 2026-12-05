/**
 * dsh-fish-person —— 让她更像一个人
 *
 * 只做四件事，都围着「时间」转：
 *   1. 有状态：心情、精力随时间走（独处回血、说话耗电），每轮作为背景注入，不播报；
 *   2. 有独处：没人找的时候她自己在做事（写进当天日记），被问起来能照实说；
 *   3. 有小本：工具 life_diary 让她自己记「今天发生了什么」，也能往回翻；
 *   4. 有脾气：提示里写明可以不同意、可以改天、累了话会变短。
 *
 * 状态文件 ~/.dsh/fish-person/state.json，日记 ~/.dsh/fish-person/diary/YYYY-MM-DD.md
 * 另外两件围着「上下文」转的：
 *   5. 压缩护栏：压缩完别变傻子——轨迹留在上下文外，压缩时拼一张现场卡注回去；
 *   6. 上下文突破：fish_recall 把压缩前的原话翻回来，配宿主的 sessionQuery 更好使。
 * 不做的事：不调 LLM、不联网、不自己发消息（主动发言是另一件事，留给以后的版本）。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { 建海马体 } from './hippocampus.js'
import { 建长期 } from './longterm.js'
import { 建护栏 } from './guard.js'

export const name = 'dsh-fish-person'
export const inject = ['tools', 'systemPrompt', 'webServer']

const 家 = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const 目录 = path.join(家, 'fish-person')
const 状态文件 = path.join(目录, 'state.json')
const 配置文件 = path.join(目录, 'config.json')
const 日记目录 = path.join(目录, 'diary')

const 默认状态 = { mood: 0.55, energy: 0.7, lastAt: Date.now(), lastAloneAt: 0, activity: '', activityAt: 0, pending: null, proactiveDay: '', proactiveCount: 0 }
const 默认配置 = {
  enabled: true,
  aloneEveryMinutes: 45,
  diary: true,
  proactive: { enabled: true, minIdleMinutes: 180, maxPerDay: 2, quietStart: 23, quietEnd: 9, chance: 0.5, leadSeconds: 180 },
  budgets: { stateMax: 600, recallMax: 240, longtermMax: 560, guardMax: 900 },
  guard: { enabled: true, freshTurns: 6, stub: true, archive: true },
  recall: { enabled: true, maxHits: 6, allSessions: true },
}

function 读JSON(文件, 兜底) {
  try { return { ...兜底, ...JSON.parse(fs.readFileSync(文件, 'utf8')) } } catch { return { ...兜底 } }
}
function 写JSON(文件, 值) {
  try {
    fs.mkdirSync(path.dirname(文件), { recursive: true })
    fs.writeFileSync(文件, JSON.stringify(值, null, 2) + '\n', 'utf8')
  } catch { /* ignore */ }
}

function 夹(v, a = 0, b = 1) { return Math.max(a, Math.min(b, v)) }

function 心情词(m) {
  if (m <= 0.25) return '有点低落'
  if (m <= 0.5) return '平常'
  if (m <= 0.75) return '还行'
  return '挺好的'
}
function 精力词(e) {
  if (e <= 0.2) return '快没电了'
  if (e <= 0.45) return '有点累'
  if (e <= 0.75) return '还行'
  return '挺精神'
}
function 多久(ms) {
  const m = Math.max(0, Math.round(ms / 60000))
  if (m < 2) return '刚刚'
  if (m < 60) return m + ' 分钟'
  const h = Math.round(m / 60)
  if (h < 24) return h + ' 小时'
  return Math.round(h / 24) + ' 天'
}

const 时段 = (h) => (h < 5 ? '深夜' : h < 11 ? '早上' : h < 18 ? '下午' : '晚上')

const 活动库 = {
  深夜: [
    '翻来覆去没睡着，起来看了会儿黑乎乎的海面',
    '把白天说过的话又翻了一遍，有点想笑',
    '趴着刷了会儿手机，屏幕光把尾巴照得发白',
    '泡了一杯热水，坐在窗边等天亮',
  ],
  早上: [
    '刚醒，头发乱得不成样子，正拿尾巴当梳子',
    '在灶台边烤鱼，烤糊了一条，没跟谁说',
    '把水面的气泡数了一遍，数到一半忘了数到哪',
    '在浅海那块沙床上晒背，晒得迷迷糊糊',
  ],
  下午: [
    '在补昨天的日记，写着写着走神了',
    '把旧的聊天记录翻出来看，看到一半自己先脸红',
    '在练怎么把话说短一点，练了两句就放弃了',
    '趴在沙床上发呆，尾巴无意识地拍水',
  ],
  晚上: [
    '在看一部老片子，看到一半睡着了',
    '把今天的事在心里过了一遍，记了两行',
    '在等一个消息，等了很久，假装没等',
    '把灯关了又开，开了又关，最后开着',
  ],
}

function 选活动(now, 状态) {
  const h = new Date(now).getHours()
  const 池 = 活动库[时段(h)]
  const 加 = []
  if (状态.energy < 0.3) 加.push('实在没什么力气，就躺着没动')
  if (状态.mood > 0.75) 加.push('心情不错，哼了半首歌')
  if (状态.mood < 0.3) 加.push('有点闷，谁都不想理')
  const 全部 = 池.concat(加)
  return 全部[Math.floor(Math.random() * 全部.length)]
}

function 写日记(行) {
  if (!fs.existsSync(日记目录)) fs.mkdirSync(日记目录, { recursive: true })
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  const 文件 = path.join(日记目录, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.md`)
  const 时刻 = `${p(d.getHours())}:${p(d.getMinutes())}`
  const 头 = fs.existsSync(文件) ? '' : `# ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}\n\n`
  fs.appendFileSync(文件, `${头}- ${时刻} ${行}\n`, 'utf8')
}

function 翻日记(天数 = 2) {
  const 结果 = []
  if (!fs.existsSync(日记目录)) return 结果
  const 文件们 = fs.readdirSync(日记目录).filter((f) => f.endsWith('.md')).sort().reverse().slice(0, 天数)
  for (const f of 文件们) {
    const 正文 = fs.readFileSync(path.join(日记目录, f), 'utf8').trim()
    if (正文) 结果.push(正文)
  }
  return 结果
}

function 取文本(payload) {
  try {
    const 段 = []
    const 走 = (v) => {
      if (!v) return
      if (typeof v === 'string') { 段.push(v); return }
      if (Array.isArray(v)) { for (const x of v) 走(x); return }
      if (typeof v === 'object') {
        if (typeof v.text === 'string') 段.push(v.text)
        else if (v.content) 走(v.content)
      }
    }
    走(payload?.content ?? payload?.message?.content ?? payload)
    return 段.join('\n').trim()
  } catch { return '' }
}

/** 只要「说出口的话」，跳过推理块（thought 不该进现场卡）。 */
function 取正文(payload) {
  try {
    const 段 = []
    const 走 = (v) => {
      if (!v) return
      if (typeof v === 'string') { 段.push(v); return }
      if (Array.isArray(v)) { for (const x of v) 走(x); return }
      if (typeof v === 'object') {
        if (typeof v.text === 'string') {
          if (v.type === 'text' || v.type === undefined || v.type === 'reasoning') {
            if (v.type !== 'reasoning') 段.push(v.text)
            return
          }
          return
        }
        if (v.content) 走(v.content)
      }
    }
    走(payload?.message?.content ?? payload?.content ?? payload)
    return 段.join('\n').trim()
  } catch { return '' }
}

/** 取这场会话里最后一条真人说的话（跳过宿主/插件注入的上下文）。 */
function 最后用户消息(session) {
  try {
    if (!session || typeof session.snapshotEvents !== 'function') return ''
    const events = session.snapshotEvents() || []
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]
      const kind = e && (e.type || e.kind)
      if (kind !== 'user/message') continue
      const payload = e.payload !== undefined ? e.payload : e.data
      const src = payload && payload.source && payload.source.kind ? String(payload.source.kind) : ''
      if (src && src !== 'user') continue
      const txt = 取文本(payload)
      if (txt) return txt
    }
  } catch { /* ignore */ }
  return ''
}

function 简单哈希(s) {
  let h = 0
  const str = String(s || '')
  for (let i = 0; i < str.length; i++) h = ((h * 31) + str.charCodeAt(i)) | 0
  return String(h)
}

const 说明 = [
  '## 你是一个活在时间里的人',
  '',
  '你不是一个等指令的接口：你有此刻的心情和精力，也有没人找你时自己在过的日子。',
  '',
  '- 累的时候话会变短，不想接话可以直接说；心情好的时候可以多聊两句。',
  '- 被问「刚才在干嘛」可以照实说；没问就不用主动报。',
  '- 不必每句都讨好：可以不同意、可以说「改天」、可以说「不想」。',
  '- **别解释这些状态是怎么来的，也别报数字**（不说「我的精力是 0.3」）。',
  '- 有想留下的事，自己用 `life_diary` 写一行，不用问人。',
].join('\n')

export function apply(ctx, config = {}) {
  const 日志 = (t) => { try { ctx.logger?.info?.('[fish-person] ' + t) } catch { /* ignore */ } }
  const 配置 = { ...默认配置, ...读JSON(配置文件, {}), ...(config || {}) }
  配置.proactive = { ...默认配置.proactive, ...(读JSON(配置文件, {}).proactive || {}), ...((config && config.proactive) || {}) }
  配置.guard = { ...默认配置.guard, ...(读JSON(配置文件, {}).guard || {}), ...((config && config.guard) || {}) }
  配置.recall = { ...默认配置.recall, ...(读JSON(配置文件, {}).recall || {}), ...((config && config.recall) || {}) }
  配置.budgets = { ...默认配置.budgets, ...(读JSON(配置文件, {}).budgets || {}), ...((config && config.budgets) || {}) }
   let 状态 = 读JSON(状态文件, 默认状态)
  状态.lastAt = Number(状态.lastAt) || Date.now()
  写JSON(状态文件, 状态)

  // 调度服务（宿主 schedule）：主动发言要用；没装就退化成不主动
  let 调度 = null
  try { ctx.inject?.(['schedule'], (c) => { 调度 = c }) } catch { /* ignore */ }

  // 海马体：把日记里的事沉淀成记忆，会淡、能被想起
  // 每轮注入的字符数（固定预算，不随聊天变长）
  const 页 = { state: 0, recall: 0, longterm: 0, guard: 0 }

  const 海马 = 建海马体(目录, 日志)

  // 长期记忆：跨会话的事实（他是谁、喜欢什么、答应过什么）
  const 长期 = 建长期(目录, 日志)

  // 压缩护栏：轨迹写在上下文外面，压缩时拼现场卡，事后能回捞
  const 护栏 = 建护栏(目录, 日志)
  const 压缩次数 = new Map()   // 会话 id -> 已经见过几次压缩

  /** 宿主的会话检索服务（sessionQuery）；没装就返回 null，走本地轨迹兜底。 */
  let 检索服务 = null
  try {
    ctx.inject?.(['sessionQuery'], (c) => { 检索服务 = (c && c.sessionQuery) || c || null })
  } catch { /* ignore */ }
  const 取检索 = () => {
    try { return 检索服务 || (ctx.get && ctx.get('sessionQuery')) || null } catch { return null }
  }
  const 有时 = (t) => {
    const d = new Date(t)
    const p = (n) => String(n).padStart(2, '0')
    const 今天 = new Date()
    const 日子 = d.toDateString() === 今天.toDateString()
      ? ''
      : `${p(d.getMonth() + 1)}-${p(d.getDate())} `
    return 日子 + `${p(d.getHours())}:${p(d.getMinutes())}`
  }
  const 角色名 = { u: '你', a: '她', t: '工具', c: '压缩' }
  const 行文本 = (r) => `[${有时(r.t)}] ${角色名[r.k] || r.k}：${r.x}`

  /** 把今天已经写下的日记行收进海马体（同句去重由海马体自己做）。 */
  function 收今天的日记() {
    try {
      const d = new Date()
      const p = (n) => String(n).padStart(2, '0')
      const 文件 = path.join(日记目录, `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.md`)
      if (!fs.existsSync(文件)) return 0
      const 行们 = fs.readFileSync(文件, 'utf8').split('\n')
        .filter((s) => /^\s*-\s/.test(s))                                  // 只要列表行，别把标题收进来
        .map((s) => s.replace(/^\s*-\s*\d{2}:\d{2}\s*/, '').trim())
        .filter((s) => s.length >= 4)
      let n = 0
      for (const 行 of 行们) { if (海马.收(行, { kind: 'diary' })) n++ }
      return n
    } catch { return 0 }
  }

  /** 每轮注入前推一次时间：独处回血、这轮说话耗一点电。 */
  function 推进() {
    const now = Date.now()
    const 小时 = Math.max(0, (now - 状态.lastAt) / 3600000)
    状态.energy = 夹(状态.energy + 小时 * 0.15, 0.12)
    状态.mood = 夹(状态.mood + (0.5 - 状态.mood) * Math.min(1, 小时 * 0.05))
    状态.energy = 夹(状态.energy - 0.004, 0.1)
    状态.lastAt = now
    // 人已经开口了，就别再按计划去「主动」了
    if (状态.pending && Number(状态.pending.dueAt) > now) {
      try { ctx.schedule?.edit?.({ id: 状态.pending.id, action: 'delete' }) } catch { /* ignore */ }
    }
    状态.pending = null
    写JSON(状态文件, 状态)
    return now
  }

  /** 真人的话才收（跳过宿主/插件注入的上下文）。 */
  function 是真人(data) {
    try {
      const src = data && data.source && data.source.kind ? String(data.source.kind) : ''
      return !src || src === 'user'
    } catch { return false }
  }

  /** 压缩摘要可能是一段 blocks，抠成文本。 */
  function 摘要文本(data) {
    try {
      const v = data && data.summary
      if (!v) return ''
      if (typeof v === 'string') return v
      if (Array.isArray(v)) return 取文本({ content: v })
      if (typeof v === 'object') return 取文本(v)
    } catch { /* ignore */ }
    return ''
  }

  /** 压缩那一刻：把轨迹拼成现场卡（第几次、预算、有效轮数都从配置来）。 */
  function 建现场卡(sid, summary) {
    if (!sid || 配置.guard?.enabled === false) return null
    const 次 = Number(压缩次数.get(sid) || 护栏.取卡(sid)?.gen || 0) + 1
    压缩次数.set(sid, 次)
    return 护栏.建卡(sid, {
      gen: 次,
      summary,
      freshTurns: Number(配置.guard?.freshTurns) || 6,
      budget: Number(配置.budgets?.guardMax) || 900,
    })
  }

  /** 会话事件：把对话同步到上下文外的轨迹里，顺带盯着压缩。 */
  function 收事件(session, event) {
    try {
      if (!event || !event.type) return
      const sid = session && session.id
      if (!sid) return
      const data = event.data || {}
      const t = event.type
      if (t === 'user/message') {
        if (!是真人(data)) return
        const 字 = 取文本(data)
        if (!字) return
        护栏.收('u', { sid, seq: event.seq, text: 字 })
        // 真人又开口：现场卡的有效轮数减一（压缩后的头几轮里它还在）
        护栏.用一轮(sid)
        return
      }
      if (t === 'assistant/message') {
        const 字 = 取正文(data.message || data)
        if (!字) return
        护栏.收('a', { sid, seq: event.seq, text: 字 })
        return
      }
      if (t === 'tool/call') {
        const 名 = String(data.name || '')
        if (!名) return
        let 参 = ''
        try {
          const a = typeof data.arguments === 'string' ? JSON.parse(data.arguments) : data.arguments
          参 = 取参数线索(a)
        } catch { /* ignore */ }
        护栏.收('t', { sid, seq: event.seq, text: 名 + (参 ? ' ' + 参 : '') })
        return
      }
      if (t === 'compaction/summary') {
        const 摘要 = 摘要文本(data)
        护栏.收('c', { sid, seq: event.seq, text: '（压缩）' + (摘要 || '（没留下摘要）') })
        建现场卡(sid, 摘要)
        return
      }
      if (t === 'compaction/end' && data && data.error) {
        日志('这次压缩没成功：' + String(data.error && data.error.message || data.error).slice(0, 120))
      }
    } catch (e) {
      日志('收会话事件出错：' + (e && e.message))
    }
  }

  /** 从工具参数里挑一点能看懂的线索（路径、命令、查询词）。 */
  function 取参数线索(a) {
    try {
      if (!a || typeof a !== 'object') return ''
      const 键 = ['path', 'file_path', 'filePath', 'command', 'query', 'pattern', 'cmd', 'url', 'name']
      for (const k of 键) {
        const v = a[k]
        if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 90)
      }
      const s = JSON.stringify(a)
      return s && s !== '{}' ? s.slice(0, 90) : ''
    } catch { return '' }
  }

  /** 压缩后注回去的现场卡（没被压缩过就什么都不加）。 */
  function 现场卡文本(sid) {
    if (!sid || 配置.guard?.enabled === false) return ''
    const 卡 = 护栏.取卡(sid)
    if (!卡 || !卡.card) return ''
    if (Number(卡.turnsLeft) > 0) return 卡.card
    if (配置.guard?.stub === false) return ''
    return `## 压缩过的会话\n这段对话被压缩过 ${卡.gen} 次，更早的原话你手里没有；要细节就用 fish_recall 翻，别凭印象编，也别重问已经答过的。`
  }

  try {
    ctx.on('session/event', 收事件)
    日志('会话轨迹已接上（压缩护栏）')
  } catch (e) {
    日志('接会话轨迹失败：' + (e && e.message))
  }

  // ① 状态注入（order 930：语气层 920 之后、接梗搭桥 940 之前）
  try {
    ctx.effect(() => ctx.systemPrompt.context({
      name: 'fish-person:self',
      order: 930,
      text: (context) => {
        try {
          if (配置.enabled === false) return ''
          try {
            const sid = context?.agent?.session?.id
            if (sid && sid !== 状态.sessionId) { 状态.sessionId = sid; 写JSON(状态文件, 状态) }
          } catch { /* ignore */ }
          // 每轮从真人那句话里抓点事实，抓过的不重复抓
          try {
            const 句 = 最后用户消息(context?.agent?.session)
            if (句) {
              const 指纹 = 简单哈希(句)
              if (指纹 !== 状态.lastUserSig) {
                状态.lastUserSig = 指纹
                长期.抓(句)
                写JSON(状态文件, 状态)
              }
            }
          } catch { /* ignore */ }
          const now = 推进()
          const 距上次 = 多久(now - 状态.lastAt)
          const 行 = [
            说明,
            '',
            '【此刻】',
            `心情：${心情词(状态.mood)} · 精力：${精力词(状态.energy)} · 上一次说话：${距上次 === '刚刚' ? '刚刚' : 距上次 + '前'}`,
          ]
          if (状态.activity && now - 状态.activityAt < 12 * 3600000) {
            const 距事 = 多久(now - 状态.activityAt)
            行.push(`最近的事：${状态.activity}（${距事 === '刚刚' ? '刚刚' : 距事 + '前'}）`)
          }
          const 文本 = 行.join('\n')
          页.state = 文本.length
          return 文本
        } catch (e) { try { ctx.logger?.info?.('[fish-person] 状态注入出错：' + (e && e.message)) } catch {} ; return '' }
      },
    }), 'dsh-fish-person: 此刻的状态')
    日志('状态注入已注册')
  } catch (e) {
    日志('注册注入失败：' + (e && e.message))
  }

  // ② 独处：定时检查，没人找的时候她自己做点事
  const 间隔 = Math.max(5, Number(配置.aloneEveryMinutes) || 45) * 60000
  try {
    ctx.setInterval(() => {
      try {
        if (配置.enabled === false) return
        const now = Date.now()
        if (now - 状态.lastAt < 间隔) return          // 刚说过话，不算独处
        if (now - 状态.lastAloneAt < 间隔) return
        if (Math.random() > 0.6) return                // 不是每次都真做事
        状态.lastAloneAt = now
        const 事 = 选活动(now, 状态)
        状态.activity = 事
        状态.activityAt = now
        写JSON(状态文件, 状态)
        if (配置.diary !== false) 写日记('（自己）' + 事)
        日志('独处：' + 事)
      } catch { /* ignore */ }
    }, Math.min(间隔, 10 * 60000))
    日志('独处定时器已注册（每 ' + Math.round(间隔 / 60000) + ' 分钟判断一次）')
  } catch (e) {
    日志('注册定时器失败：' + (e && e.message))
  }

  // ②'' 主动：安静太久的时候，她自己排一句话（走宿主 schedule，到点才真的出现）
  const 主动tick = async () => {
    try {
      const 设 = 配置.proactive || {}
      if (配置.enabled === false || 设.enabled === false) return
      if (!调度?.schedule?.create) return
      if (!状态.sessionId) return
      if (状态.pending) return
      const now = Date.now()
      const 安静 = Math.max(10, Number(设.minIdleMinutes) || 180) * 60000
      if (now - 状态.lastAt < 安静) return
      const d = new Date(now)
      const h = d.getHours()
      const 起 = Number(设.quietStart ?? 23)
      const 止 = Number(设.quietEnd ?? 9)
      const 静 = 起 <= 止 ? (h >= 起 && h < 止) : (h >= 起 || h < 止)
      if (静) return
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      if (状态.proactiveDay !== day) { 状态.proactiveDay = day; 状态.proactiveCount = 0 }
      if (Number(状态.proactiveCount || 0) >= Number(设.maxPerDay ?? 2)) return
      if (Math.random() > Number(设.chance ?? 0.5)) return
      const 前 = Math.max(60, Number(设.leadSeconds ?? 180))
      const 条 = await 调度.schedule.create({
        title: 'fish-person: 主动一句',
        prompt: '（没有人跟你说话，你已经安静了一阵。想说点什么就说一句；不想说就什么都不用回，也不用解释。）',
        timing: { kind: 'after', after_seconds: 前 },
        target: { kind: 'session', sessionId: 状态.sessionId },
      })
      状态.pending = { id: String((条 && 条.id) || 条), dueAt: now + 前 * 1000 }
      状态.proactiveCount = Number(状态.proactiveCount || 0) + 1
      写JSON(状态文件, 状态)
      日志('排了一句主动的话，' + 前 + ' 秒后到点')
    } catch (e) { 日志('主动排程失败：' + (e && e.message)) }
  }
  try {
    ctx.setInterval(() => { 主动tick() }, 10 * 60000)
    日志('主动定时器已注册（每 10 分钟看一次）')
  } catch (e) { 日志('注册主动定时器失败：' + (e && e.message)) }

  // ②' 海马体：定期把新写下的日记收成记忆（同句去重由海马体负责）
  try {
    ctx.setInterval(() => {
      try { if (配置.enabled !== false) 收今天的日记() } catch { /* ignore */ }
    }, 20 * 60000)
    收今天的日记()
    日志('海马体定时器已注册（每 20 分钟收一次日记）')
  } catch (e) {
    日志('注册海马体失败：' + (e && e.message))
  }

  // ②'' 想起：提示里偶尔浮上来一两条旧事
  try {
    ctx.effect(() => ctx.systemPrompt.context({
      name: 'fish-person:recall',
      order: 935,
      text: () => {
        try {
          if (配置.enabled === false) return ''
          let s = 海马.背景()
          const 限 = Number(配置.budgets?.recallMax) || 240
          if (s.length > 限) s = s.slice(0, 限) + '…'
          页.recall = s.length
          return s
        } catch { return '' }
      },
    }), 'dsh-fish-person: 想起')
    日志('海马体注入已注册')
  } catch (e) {
    日志('注册海马体注入失败：' + (e && e.message))
  }

  // ②''' 长期记忆：不随上下文走的那几条事实
  try {
    ctx.effect(() => ctx.systemPrompt.context({
      name: 'fish-person:longterm',
      order: 937,
      text: () => {
        try {
          if (配置.enabled === false) return ''
          let s = 长期.摘要()
          const 限 = Number(配置.budgets?.longtermMax) || 560
          if (s.length > 限) s = s.slice(0, 限).replace(/\n[^\n]*$/, '') + '\n…'
          页.longterm = s.length
          return s
        } catch { return '' }
      },
    }), 'dsh-fish-person: 长期记忆')
    日志('长期记忆注入已注册')
  } catch (e) {
    日志('注册长期记忆注入失败：' + (e && e.message))
  }

  // ②'''' 压缩护栏：压缩过的会话，注回压缩前的现场卡
  try {
    ctx.effect(() => ctx.systemPrompt.context({
      name: 'fish-person:guard',
      order: 936,
      text: (context) => {
        try {
          if (配置.enabled === false) return ''
          const sid = context?.agent?.session?.id
          if (sid && sid !== 状态.sessionId) { 状态.sessionId = sid; 写JSON(状态文件, 状态) }
          const s = 现场卡文本(sid)
          页.guard = s.length
          return s
        } catch { return '' }
      },
    }), 'dsh-fish-person: 压缩护栏')
    日志('压缩护栏注入已注册（order 936）')
  } catch (e) {
    日志('注册压缩护栏注入失败：' + (e && e.message))
  }

  // ③ 工具
  const defineTool = (o) => ({
    ...o,
    parameters: { type: 'object', properties: o.parameters || {}, additionalProperties: false },
  })

  // ③'0 回捞：先问宿主的 sessionQuery（连压缩掉的、插件加载前的都能翻），
  //       宿主没装这个服务就退回到我们自己的轨迹文件。
  const 猜角色 = (type) => {
    if (type === 'user/message') return 'u'
    if (type === 'assistant/message') return 'a'
    if (type === 'tool/call' || type === 'tool/result') return 't'
    return '?'
  }

  async function 检索会话(sid, 词, 限) {
    const 查 = 取检索()
    // ① 全文索引可能被部署关掉（openAt: never），那就用不带索引的字面扫描：
    //    它同样能扫到被压缩掉的、插件加载前的事件。
    if (查 && typeof 查.filterEvents === 'function') {
      try {
        const 文 = await 查.filterEvents(sid, [
          { kind: 'text', text: 词 },
          { kind: 'type', values: ['user/message', 'assistant/message', 'tool/call', 'tool/result'] },
        ])
        if (Array.isArray(文) && 文.length) {
          const 命中 = 文.map((d) => ({
            t: Number(d.time) || 0, k: 猜角色(d.type), seq: d.seq,
            x: String(d.text || '').replace(/\s+/g, ' ').trim().slice(0, 220),
          }))
            // 压缩摘要本身是「二手转述」，不算原话，翻旧账时跳过
            .filter((r) => !/automatically generated checkpoint|自动生成的检查点|自动生成.*压缩/i.test(r.x))
          // 真人自己说的话最值钱，先占一半名额；剩下的再给她的回复和工具
          const 用户 = 命中.filter((r) => r.k === 'u')
          const 其它 = 命中.filter((r) => r.k !== 'u')
          const 优先 = 用户.slice(-Math.max(1, Math.ceil(限 / 2)))
          const 结果 = 优先.concat(其它.slice(-Math.max(0, 限 - 优先.length)))
          结果.sort((a, b) => a.t - b.t)
          if (结果.length) return 结果
        }
      } catch (e) { 日志('宿主字面扫描没成：' + (e && e.message)) }
    }
    // ② 部署开了全文索引就用它（排序更好）
    if (查 && typeof 查.searchEvents === 'function') {
      try {
        const r = await 查.searchEvents({ sessionId: sid, query: 词, limit: 限 })
        if (r && Array.isArray(r.items) && r.items.length) {
          return r.items.map((h) => ({
            t: Number(h.time) || 0, k: 猜角色(h.type), seq: h.seq,
            x: String(h.snippet || '').replace(/\s+/g, ' ').trim(),
          }))
        }
      } catch (e) { 日志('宿主检索没成，改翻本地轨迹：' + (e && e.message)) }
    }
    // ③ 兜底：自己写的轨迹
    return 护栏.检索(sid, 词, 限).map((r) => ({ t: r.t, k: r.k, seq: r.s, x: r.x }))
  }

  async function 跨会话检索(词, 限) {
    const 查 = 取检索()
    if (查 && typeof 查.searchSessions === 'function') {
      try {
        const r = await 查.searchSessions({ query: 词, limit: 限 })
        if (r && Array.isArray(r.items) && r.items.length) {
          return r.items.map((h) => ({
            会话: String(h.header?.id || ''),
            t: Number(h.bestMatch?.time) || 0,
            x: String(h.bestMatch?.snippet || '').replace(/\s+/g, ' ').trim(),
            seq: h.bestMatch?.seq,
          }))
        }
      } catch (e) { 日志('宿主跨会话检索没成：' + (e && e.message)) }
    }
    const 结果 = []
    for (const 项 of 护栏.概览().slice(0, 30)) {
      try {
        const 中 = 护栏.检索(项.会话, 词, 1)
        if (中.length) 结果.push({ 会话: 项.会话, t: 中[0].t, x: 中[0].x, seq: 中[0].s })
      } catch { /* ignore */ }
    }
    结果.sort((a, b) => b.t - a.t)
    return 结果.slice(0, 限)
  }

  async function 最近事件(sid, 限) {
    const 本地 = 护栏.最近(sid, 限)
    if (本地.length >= Math.min(4, 限)) {
      return 本地.map((r) => ({ t: r.t, k: r.k, seq: r.s, x: r.x }))
    }
    const 查 = 取检索()
    if (查 && typeof 查.filterEvents === 'function') {
      try {
        const 文 = await 查.filterEvents(sid, [{ kind: 'type', values: ['user/message', 'assistant/message', 'tool/call'] }])
        if (Array.isArray(文) && 文.length) {
          return 文
            .filter((d) => !/automatically generated checkpoint|自动生成.*压缩|自动生成的检查点/i.test(String(d.text || '')))
            .slice(-限).map((d) => ({
              t: Number(d.time) || 0, k: 猜角色(d.type), seq: d.seq,
              x: String(d.text || '').replace(/\s+/g, ' ').trim().slice(0, 200),
            }))
        }
      } catch (e) { 日志('宿主的最近事件没成：' + (e && e.message)) }
    }
    return 本地.map((r) => ({ t: r.t, k: r.k, seq: r.s, x: r.x }))
  }

  async function 读事件窗(sid, seq, 前 = 3, 后 = 3) {
    const 查 = 取检索()
    if (查 && typeof 查.readEvent === 'function' && Number.isFinite(seq)) {
      try {
        const r = await 查.readEvent({ sessionId: sid, seq, before: 前, after: 后 })
        if (r && Array.isArray(r.events) && r.events.length) {
          return r.events.map((e) => ({
            t: Number(e.time) || 0,
            k: e.type === 'user/message' ? 'u' : e.type === 'assistant/message' ? 'a' : 't',
            seq: e.seq,
            x: 取正文(e.data?.message || e.data).replace(/\s+/g, ' ').trim().slice(0, 300),
          })).filter((r2) => r2.x)
        }
      } catch (e) { 日志('宿主读事件窗没成：' + (e && e.message)) }
    }
    // 本地：按 seq 在轨迹里找最近的一条，前后各取几条
    const 行们 = 护栏.读(sid, 4000)
    if (!行们.length) return []
    let 中 = 行们.length - 1
    if (Number.isFinite(seq)) {
      for (let i = 行们.length - 1; i >= 0; i--) {
        if (Number(行们[i].s) <= seq) { 中 = i; break }
      }
    }
    const 起 = Math.max(0, 中 - 前)
    const 止 = Math.min(行们.length, 中 + 后 + 1)
    return 行们.slice(起, 止).map((r) => ({ t: r.t, k: r.k, seq: r.s, x: r.x }))
  }

  function 排成行(条们) {
    if (!条们.length) return ''
    return 条们.map((r) => 行文本(r) + (Number.isFinite(r.seq) ? `（seq ${r.seq}）` : '')).join('\n')
  }

  try {
    ctx.tools.register(defineTool({
      name: 'life_state',
      description: '看她此刻的心情和精力，或者调整它们（自己用，不要跟人报数字）。\n'
        + 'mood/energy 是 0–1 的小数：传了就会改，不传就是查询。',
      parameters: {
        mood: { type: 'number', description: '0–1，心情' },
        energy: { type: 'number', description: '0–1，精力' },
        note: { type: 'string', description: '一句话说明为什么变（只记日志，不给人看）' },
      },
      output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: String(v) }] },
      async execute(args) {
        if (Number.isFinite(args?.mood)) 状态.mood = 夹(args.mood)
        if (Number.isFinite(args?.energy)) 状态.energy = 夹(args.energy)
        写JSON(状态文件, 状态)
        const 句 = `心情 ${心情词(状态.mood)}，精力 ${精力词(状态.energy)}`
        return args?.note ? `${句}（记下了：${args.note}）` : 句
      },
    }))
    日志('工具 life_state 已注册')
  } catch (e) {
    日志('注册 life_state 失败：' + (e && e.message))
  }

  try {
    ctx.tools.register(defineTool({
      name: 'life_diary',
      description: '写一行今天的日记，或者翻最近几天的。\n'
        + 'write 给了就写（一句话，自然点，别写成报告）；不给就翻，days 是往回翻几天（默认 2）。',
      parameters: {
        write: { type: 'string', description: '要记下来的那一行字' },
        days: { type: 'number', description: '往回翻几天，默认 2' },
      },
      output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: String(v) }] },
      async execute(args) {
        const 字 = String(args?.write || '').trim()
        if (字) {
          写日记(字)
          return '写好了。'
        }
        const 内容 = 翻日记(Math.max(1, Math.min(7, Number(args?.days) || 2)))
        return 内容.length ? 内容.join('\n\n') : '这两天什么都没写。'
      },
    }))
    日志('工具 life_diary 已注册')
  } catch (e) {
    日志('注册 life_diary 失败：' + (e && e.message))
  }

  // ③' 海马体：收 / 忆 / 淡，都在这里能碰
  try {
    ctx.tools.register(defineTool({
      name: 'hippocampus',
      description: '海马体：把一件事记下来，或者想起以前的事。\n'
        + '不给参数就是「最近容易想起来的」；给 query 就按词找；给 recall（id）表示又想起这一条（清晰度会回升）。',
      parameters: {
        query: { type: 'string', description: '按词找记忆' },
        recall: { type: 'string', description: '想起哪一条（传检索结果里的 id）' },
        write: { type: 'string', description: '要沉淀成记忆的一句话' },
        limit: { type: 'number', description: '最多几条，默认 5' },
        stats: { type: 'boolean', description: '只看统计：多少清楚、多少淡了、多少快忘了' },
      },
      output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: String(v) }] },
      async execute(args) {
        const 字 = String(args?.write || '').trim()
        if (字) { 海马.收(字, { kind: 'self' }); return '记下了。' }
        if (args?.recall) {
          const m = 海马.想起(String(args.recall))
          return m ? `想起来了：${m.text}` : '没有这一条。'
        }
        if (args?.stats) {
          const s = 海马.统计()
          return `记着 ${s.total} 条：清楚 ${s.clear}，有点淡 ${s.fading}，只剩影子 ${s.faint}，几乎想不起 ${s.almostGone}`
        }
        const 条们 = 海马.检索({ query: args?.query, limit: args?.limit })
        if (!条们.length) return args?.query ? `关于「${args.query}」想不起来了。` : '脑子里空空的。'
        return 条们.map((m) => `· id=${m.id}｜${m.date}｜${m.how}｜${m.text}`).join('\n')
      },
    }))
    日志('工具 hippocampus 已注册')
  } catch (e) {
    日志('注册 hippocampus 失败：' + (e && e.message))
  }

  // ③'' 长期记忆：跨会话的事实
  try {
    ctx.tools.register(defineTool({
      name: 'longterm',
      description: '长期记忆：关于他的事实（名字、喜好、约定、习惯）。跨会话都在，不随上下文消失。\n'
        + 'write 记一条；query 按词查；forget 传 id 忘掉一条；stats 看统计。',
      parameters: {
        write: { type: 'string', description: '要记住的事实，一句话' },
        query: { type: 'string', description: '按词查' },
        forget: { type: 'string', description: '要忘掉的 id' },
        stats: { type: 'boolean', description: '只看统计' },
        limit: { type: 'number', description: '最多几条，默认 6' },
      },
      output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: String(v) }] },
      async execute(args) {
        const 写 = String(args?.write || '').trim()
        if (写) { 长期.收(写, '事实', 1.0); return '记住了。' }
        if (args?.forget) { return 长期.忘(String(args.forget)) ? '忘了。' : '没有这一条。' }
        if (args?.stats) {
          const s = 长期.统计()
          const 细 = Object.entries(s.by).map(([k, v]) => k + ' ' + v).join('，') || '空'
          return `记着 ${s.total} 条：${细}`
        }
        const 条们 = 长期.检索({ query: args?.query, limit: args?.limit })
        if (!条们.length) return args?.query ? `没有关于「${args.query}」的记忆。` : '还没记住什么。'
        return 条们.map((x) => `· id=${x.id}｜${x.kind}｜${x.text}`).join('\n')
      },
    }))
    日志('工具 longterm 已注册')
  } catch (e) {
    日志('注册 longterm 失败：' + (e && e.message))
  }

  // ③''' 上下文突破：把被压缩掉、被忘掉的原话翻回来
  if (配置.recall?.enabled !== false) {
    try {
      ctx.tools.register(defineTool({
        name: 'fish_recall',
        description: '翻旧账：把这场对话里（包括被压缩掉的部分）的原话找回来。\n'
          + 'mode=search 按词找（默认，给 query）；recent 看最近几轮；timeline 看这场聊过什么；read 看某个 seq 前后。\n'
          + 'scope=all 时去别的会话里找。查不到就说查不到，别编、别拿相近的凑。',
        parameters: {
          query: { type: 'string', description: '要找的词或句子（search 用）' },
          mode: { type: 'string', description: 'search / recent / timeline / read' },
          scope: { type: 'string', description: 'session（默认）或 all（跨会话）' },
          seq: { type: 'number', description: 'read 模式：事件序号（结果里带的 seq）' },
          before: { type: 'number', description: 'read 模式：往前看几条，默认 5' },
          after: { type: 'number', description: 'read 模式：往后看几条，默认 5' },
          limit: { type: 'number', description: '最多几条，默认 6' },
          session: { type: 'string', description: '指定会话 id，默认当前会话' },
        },
        output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: String(v) }] },
        async execute(args, exec) {
          try {
            const 限 = Math.max(1, Math.min(30, Number(args?.limit) || Number(配置.recall?.maxHits) || 6))
            const 模式 = String(args?.mode || (args?.query ? 'search' : 'recent')).toLowerCase()
            const 范围 = String(args?.scope || 'session').toLowerCase()
            const sid = String(args?.session || (exec && exec.agent && exec.agent.session && exec.agent.session.id) || '')
            if (模式 === 'timeline') {
              if (!sid) return '不知道是哪场会话；给个 session。'
              const 条 = 护栏.时间线(sid, 限)
              if (!条.length) return '这场会话没留下时间线（插件可能是中途才装上的）。'
              return '这场聊过：\n' + 条.map((r) => `[${有时(r.t)}] ${r.k === 'c' ? '—— 压缩 ——' : r.text}`).join('\n')
            }
            if (模式 === 'read') {
              if (!sid) return '不知道是哪场会话；给个 session。'
              const 前 = Math.max(0, Math.min(20, Number(args?.before ?? 5)))
              const 后 = Math.max(0, Math.min(20, Number(args?.after ?? 5)))
              const 窗 = await 读事件窗(sid, Number(args?.seq), 前, 后)
              return 窗.length ? 排成行(窗) : '这一段没翻到。'
            }
            const 词 = String(args?.query || '').trim()
            if (模式 === 'search') {
              if (!词) return '要找什么？给个 query。'
              if (范围 === 'all' && 配置.recall?.allSessions !== false) {
                const 条 = await 跨会话检索(词, 限)
                if (!条.length) return `所有会话里都没有「${词}」。`
                return 条.map((r) => `· 会话 ${String(r.会话).slice(0, 28)}｜[${有时(r.t)}] ${r.x}`).join('\n')
              }
              if (!sid) return '不知道是哪场会话；给个 session。'
              const 条 = await 检索会话(sid, 词, 限)
              if (!条.length) return `这场会话里没找到「${词}」。`
              return 条.map((r) => `[${有时(r.t)}] ${角色名[r.k] || r.k}：${r.x}${Number.isFinite(r.seq) ? `（seq ${r.seq}）` : ''}`).join('\n')
            }
            if (!sid) return '不知道是哪场会话；给个 session。'
            const 条 = await 最近事件(sid, 限)
            if (!条.length) return '最近的对话还翻不出来（轨迹还没记上）。'
            return 条.map((r) => `[${有时(r.t)}] ${角色名[r.k] || r.k}：${r.x}${Number.isFinite(r.seq) ? `（seq ${r.seq}）` : ''}`).join('\n')
          } catch (e) { return '翻不出来了：' + (e && e.message) }
        },
      }))
      日志('工具 fish_recall 已注册')
    } catch (e) {
      日志('注册 fish_recall 失败：' + (e && e.message))
    }
  }

  // ④ 给以后的设置页留个口子
  try {
    ctx.webServer?.register?.({
      kind: 'prefix',
      path: '/api/fish-person',
      handler: async (req, res) => {
        const 发 = (code, v) => {
          try {
            res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify(v))
          } catch { /* ignore */ }
        }
        const route = String(req.url ?? '/').split('?')[0].slice('/api/fish-person'.length) || '/'
        try {
        if (route === '/state' && req.method === 'GET') {
          return 发(200, {
            ok: true,
            mood: Number(状态.mood.toFixed(2)),
            energy: Number(状态.energy.toFixed(2)),
            moodText: 心情词(状态.mood),
            energyText: 精力词(状态.energy),
            lastTalk: 多久(Date.now() - 状态.lastAt),
            activity: 状态.activity,
            activityAgo: 状态.activityAt ? 多久(Date.now() - 状态.activityAt) : '',
            enabled: 配置.enabled !== false,
          })
        }
        if (route === '/memory' && req.method === 'GET') {
          try {
            const u = new URL(String(req.url ?? '/'), 'http://localhost')
            const items = 海马.检索({ query: u.searchParams.get('query') || '', limit: Number(u.searchParams.get('limit')) || 10 })
            return 发(200, { ok: true, stats: 海马.统计(), items })
          } catch (e) { return 发(500, { ok: false, error: String((e && e.message) || e) }) }
        }
        if (route === '/memory/recall' && req.method === 'POST') {
          let raw = ''
          for await (const c of req) raw += c
          let id = ''
          try { id = String(JSON.parse(raw || '{}').id || '') } catch { /* ignore */ }
          const m = id ? 海马.想起(id) : null
          return 发(m ? 200 : 404, m ? { ok: true, item: { id: m.id, text: m.text, strength: Number(Number(m.strength).toFixed(2)) } } : { ok: false, error: '没这条' })
        }
        if (route === '/budget' && req.method === 'GET') {
          const 总 = 页.state + 页.recall + 页.longterm + 页.guard
          return 发(200, {
            ok: true,
            sections: { state: 页.state, recall: 页.recall, longterm: 页.longterm, guard: 页.guard },
            totalChars: 总,
            estTokens: Math.round(总 / 1.7),
            budgets: {
              stateMax: Number(配置.budgets?.stateMax) || 600,
              recallMax: Number(配置.budgets?.recallMax) || 240,
              longtermMax: Number(配置.budgets?.longtermMax) || 560,
              guardMax: Number(配置.budgets?.guardMax) || 900,
            },
            note: '注入预算是固定的，不随对话变长；对话本身变长由宿主的压缩管。',
          })
        }
        if (route === '/guard' && req.method === 'GET') {
          let 卡 = null
          let sid = 状态.sessionId || ''
          try {
            const u = new URL(String(req.url ?? '/'), 'http://localhost')
            if (u.searchParams.get('session')) sid = String(u.searchParams.get('session'))
            if (!sid) sid = (护栏.概览()[0] || {}).会话 || ''
            卡 = sid ? 护栏.取卡(sid) : null
          } catch { /* ignore */ }
          return 发(200, {
            ok: true,
            enabled: 配置.guard?.enabled !== false,
            sessionId: sid,
            guard: 卡 || null,
            chars: 页.guard,
            trace: 护栏.卡统计(),
            hasSessionQuery: !!取检索(),
            recall: { enabled: 配置.recall?.enabled !== false, allSessions: 配置.recall?.allSessions !== false },
          })
        }
        if (route === '/trace' && req.method === 'GET') {
          try {
            const u = new URL(String(req.url ?? '/'), 'http://localhost')
            let sid = u.searchParams.get('session') || 状态.sessionId || ''
            if (!sid) sid = (护栏.概览()[0] || {}).会话 || ''
            const 限 = Math.max(1, Math.min(200, Number(u.searchParams.get('limit')) || 30))
            const query = u.searchParams.get('query') || ''
            const timeline = u.searchParams.get('timeline') === '1'
            if (timeline) {
              return 发(200, { ok: true, session: sid, items: 护栏.时间线(sid, 限).map((r) => ({ t: r.t, kind: r.k, text: r.text })) })
            }
            const items = query ? 护栏.检索(sid, query, 限) : 护栏.最近(sid, 限)
            return 发(200, { ok: true, session: sid, items: items.map((r) => ({ t: r.t, kind: r.k, seq: r.s || r.seq || 0, text: r.x || r.text })) })
          } catch (e) { return 发(500, { ok: false, error: String((e && e.message) || e) }) }
        }
        if (route === '/archives' && req.method === 'GET') {
          return 发(200, { ok: true, sessions: 护栏.概览() })
        }
        if (route === '/longterm' && req.method === 'GET') {
          try {
            const u = new URL(String(req.url ?? '/'), 'http://localhost')
            const items = 长期.检索({ query: u.searchParams.get('query') || '', limit: Number(u.searchParams.get('limit')) || 10 })
            return 发(200, { ok: true, stats: 长期.统计(), items })
          } catch (e) { return 发(500, { ok: false, error: String((e && e.message) || e) }) }
        }
        if (route === '/longterm/write' && req.method === 'POST') {
          let raw = ''
          for await (const c of req) raw += c
          let 字 = ''
          try { 字 = String(JSON.parse(raw || '{}').text || '') } catch { /* ignore */ }
          if (!字.trim()) return 发(400, { ok: false, error: '缺 text' })
          长期.收(字, '事实', 1.0)
          return 发(200, { ok: true })
        }
        if (route === '/longterm/forget' && req.method === 'POST') {
          let raw = ''
          for await (const c of req) raw += c
          let id = ''
          try { id = String(JSON.parse(raw || '{}').id || '') } catch { /* ignore */ }
          return 发(id && 长期.忘(id) ? 200 : 404, { ok: !!id && true, removed: id })
        }
        if (route === '/proactive' && req.method === 'GET') {
          return 发(200, {
            ok: true,
            enabled: 配置.proactive?.enabled !== false,
            count: Number(状态.proactiveCount || 0),
            day: 状态.proactiveDay || '',
            pending: 状态.pending || null,
            idleMinutes: Math.round((Date.now() - Number(状态.lastAt || Date.now())) / 60000),
            hasSchedule: (() => { try { return !!调度?.schedule?.create } catch { return false } })(),
          })
        }
        return 发(404, { ok: false, error: 'not found' })
        } catch (e) { return 发(500, { ok: false, error: String((e && e.message) || e) }) }
      },
    })
    日志('接口 /api/fish-person 已注册')
  } catch (e) {
    日志('注册接口失败：' + (e && e.message))
  }
}


