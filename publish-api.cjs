// publish-api.cjs —— 不依赖 github.com 网页、也不依赖 git，只走 api.github.com 上传
// 用法: 把 token 放进同目录 pat.txt（一行），然后 node publish-api.cjs
//      或 set GITHUB_PAT=ghp_xxx && node publish-api.cjs
//      可用 DSH_TAG 覆盖 tag（默认 v0.5.0）
const fs = require('fs')
const path = require('path')

const DIR = __dirname
const REPO = 'dsh-fish-person'
const TAG = process.env.DSH_TAG || 'v0.5.0'
const DESC = 'DSH plugin: 让她更像一个人（时间/心情/独处/海马体/长期记忆），压缩完不断片，旧对话能翻回来（fish_recall）'

const 跳过 = new Set(['.git', 'node_modules', 'pat.txt', 'publish.log', 'publish.ps1', 'publish-from-file.cmd', 'publish-api.cjs', 'PUBLISH.md'])
const 不上传 = (p) => 跳过.has(path.basename(p)) || p.endsWith('.tgz')

function 读token() {
  if (process.env.GITHUB_PAT) return process.env.GITHUB_PAT.trim()
  for (const f of [path.join(DIR, 'pat.txt'), path.join(DIR, '..', 'pat.txt')]) {
    try { const t = fs.readFileSync(f, 'utf8').trim(); if (t) return t } catch {}
  }
  return ''
}

const token = 读token()
if (!token) { console.error('没有 token：写进 pat.txt 或设 GITHUB_PAT'); process.exit(1) }

const H = {
  authorization: 'Bearer ' + token,
  accept: 'application/vnd.github+json',
  'user-agent': 'dsh-publish-api',
  'content-type': 'application/json',
}

async function api(method, url, body) {
  const r = await fetch('https://api.github.com' + url, { method, headers: H, body: body ? JSON.stringify(body) : undefined })
  const t = await r.text()
  let j = null
  try { j = JSON.parse(t) } catch {}
  return { status: r.status, json: j, text: t }
}

function 列文件(基, 前缀 = '') {
  const out = []
  for (const e of fs.readdirSync(path.join(基, 前缀), { withFileTypes: true })) {
    const rel = 前缀 ? 前缀 + '/' + e.name : e.name
    const abs = path.join(基, rel)
    if (不上传(abs)) continue
    if (e.isDirectory()) out.push(...列文件(基, rel))
    else out.push(rel)
  }
  return out
}

;(async () => {
  console.log('[1/6] 认证')
  const me = await api('GET', '/user')
  if (me.status !== 200) { console.error('token 无效或没权限: ' + me.status + ' ' + me.text.slice(0, 200)); process.exit(2) }
  const login = me.json.login
  console.log('      login = ' + login)

  console.log('[2/6] 仓库 ' + login + '/' + REPO)
  const chk = await api('GET', '/repos/' + login + '/' + REPO)
  if (chk.status === 404) {
    const c = await api('POST', '/user/repos', { name: REPO, description: DESC, private: false, has_issues: true, has_wiki: false })
    if (c.status >= 300) { console.error('建仓库失败: ' + c.status + ' ' + c.text.slice(0, 300)); process.exit(3) }
    console.log('      created ' + c.json.html_url)
  } else {
    console.log('      already exists')
    const u = await api('PATCH', '/repos/' + login + '/' + REPO, { description: DESC })
    console.log('      description ' + (u.status < 300 ? 'updated' : 'skip ' + u.status))
  }

  console.log('[3/6] 上传 blob')
  const files = 列文件(DIR).filter((f) => !f.startsWith('.'))
  const tree = []
  for (const f of files) {
    const 内容 = fs.readFileSync(path.join(DIR, f))
    const b = await api('POST', '/repos/' + login + '/' + REPO + '/git/blobs', { content: 内容.toString('base64'), encoding: 'base64' })
    if (b.status >= 300) { console.error('blob 失败 ' + f + ': ' + b.status + ' ' + b.text.slice(0, 200)); process.exit(4) }
    tree.push({ path: f, mode: '100644', type: 'blob', sha: b.json.sha })
    console.log('      ' + f + ' (' + 内容.length + ' bytes)')
  }

  console.log('[4/6] 树 + 提交')
  const t = await api('POST', '/repos/' + login + '/' + REPO + '/git/trees', { tree })
  if (t.status >= 300) { console.error('tree 失败: ' + t.status + ' ' + t.text.slice(0, 200)); process.exit(5) }
  const c = await api('POST', '/repos/' + login + '/' + REPO + '/git/commits', {
    message: TAG + ': 压缩护栏 + fish_recall（上下文突破）',
    tree: t.json.sha,
  })
  if (c.status >= 300) { console.error('commit 失败: ' + c.status + ' ' + c.text.slice(0, 200)); process.exit(6) }
  console.log('      commit ' + c.json.sha.slice(0, 10))

  console.log('[5/6] 建 main 分支')
  let ref = await api('POST', '/repos/' + login + '/' + REPO + '/git/refs', { ref: 'refs/heads/main', sha: c.json.sha })
  if (ref.status === 422) {
    ref = await api('PATCH', '/repos/' + login + '/' + REPO + '/git/refs/heads/main', { sha: c.json.sha, force: true })
  }
  console.log('      ref ' + ref.status)

  console.log('[6/6] 打 release（顺带建 tag）')
  const rel = await api('POST', '/repos/' + login + '/' + REPO + '/releases', {
    tag_name: TAG,
    name: TAG,
    body: 'v0.5.0：压缩护栏 + 上下文突破\n\n'
      + '- 压缩护栏：对话轨迹写在上下文外面，压缩那一刻拼一张「现场卡」注回去（用户最近原话 / 上次收在哪 / 手头在动什么 / 摘要），压缩后 6 轮有效、之后退成一行短提示\n'
      + '- fish_recall：把被压缩掉、被忘掉的原话翻回来（search / recent / timeline / read，可跨会话）；宿主 sessionQuery 索引关掉时自动退成字面扫描，再不行用本地轨迹\n'
      + '- 原有的：时间感 / 心情 / 精力 / 独处与日记 / 海马体 / 主动找人 / 长期记忆\n\n'
      + '安装：`dsh plugin --profile desktop add github:' + login + '/' + REPO + '`',
  })
  console.log('      release ' + rel.status)

  console.log('')
  console.log('DONE  https://github.com/' + login + '/' + REPO)
  console.log('install: dsh plugin --profile desktop add github:' + login + '/' + REPO)
})().catch((e) => { console.error('FAIL ' + (e && e.stack || e)); process.exit(9) })
