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
 * 不做的事：不调 LLM、不联网、不自己发消息（主动发言是另一件事，留给以后的版本）。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { 建海马体 } from './hippocampus.js'
import { 建长期 } from './longterm.js'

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
  budgets: { stateMax: 600, recallMax: 240, longtermMax: 560 },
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
   let 状态 = 读JSON(状态文件, 默认状态)
  状态.lastAt = Number(状态.lastAt) || Date.now()
  写JSON(状态文件, 状态)

  // 调度服务（宿主 schedule）：主动发言要用；没装就退化成不主动
  let 调度 = null
  try { ctx.inject?.(['schedule'], (c) => { 调度 = c }) } catch { /* ignore */ }

  // 海马体：把日记里的事沉淀成记忆，会淡、能被想起
  // 每轮注入的字符数（固定预算，不随聊天变长）
  const 页 = { state: 0, recall: 0, longterm: 0 }

  const 海马 = 建海马体(目录, 日志)

  // 长期记忆：跨会话的事实（他是谁、喜欢什么、答应过什么）
  const 长期 = 建长期(目录, 日志)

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

  // ③ 工具
  const defineTool = (o) => ({
    ...o,
    parameters: { type: 'object', properties: o.parameters || {}, additionalProperties: false },
  })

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
          const 总 = 页.state + 页.recall + 页.longterm
          return 发(200, {
            ok: true,
            sections: { state: 页.state, recall: 页.recall, longterm: 页.longterm },
            totalChars: 总,
            estTokens: Math.round(总 / 1.7),
            budgets: {
              stateMax: Number(配置.budgets?.stateMax) || 600,
              recallMax: Number(配置.budgets?.recallMax) || 240,
              longtermMax: Number(配置.budgets?.longtermMax) || 560,
            },
            note: '注入预算是固定的，不随对话变长；对话本身变长由宿主的压缩管。',
          })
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


