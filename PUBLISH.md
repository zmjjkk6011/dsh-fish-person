# 发布到 GitHub

> **v0.4.0 已上线（2026-12-05 18:23）**：<https://github.com/zmjjkk6011/dsh-fish-person>
> **v0.5.0 待上传**：更新 `package.json`、`README.md`、`cordis.patch.yml`、`lib/index.js`，新增 `lib/guard.js`；
> 上传完再去 Releases → Draft a new release → tag 填 `v0.5.0` → Publish。

## 现状

| 项 | 值 |
| --- | --- |
| 包目录 | `D:\ANDYVPN\fish-person\dsh-fish-person`，version **0.5.0** |
| 本地仓库 | 已 commit `1a97f85`、tag `v0.5.0`；**只差推到 remote** |
| tarball | `dsh-fish-person-0.5.0.tgz`（26 KB） |
| 体积 | 无词库、无二进制，纯代码（6 个文件），网页上传毫无压力 |

## 方式一：网页上传（不用 token，最快）

1. 打开仓库 <https://github.com/zmjjkk6011/dsh-fish-person>（已有，不用新建）
2. 地址栏换成 <https://github.com/zmjjkk6011/dsh-fish-person/upload/main>
3. 把 `D:\ANDYVPN\fish-person\_upload\dsh-fish-person` 里的**全部内容**拖进去（连同 `lib/` 目录一起拖，路径会自动保持）
4. 底部 **Commit changes**，提交信息写 `v0.5.0: 压缩护栏 + fish_recall（上下文突破）`
5. 传完去 **Releases → Draft a new release**，tag 填 `v0.5.0`，标题 `v0.5.0`，点 Publish

## 方式二：token 推（带提交历史，本机 github.com 通的时候用）

1. <https://github.com/settings/tokens/new> → 7 days → 勾 `repo`（或 fine-grained 给 Contents 读写）→ Generate
2. 粘进 `D:\ANDYVPN\fish-person\dsh-fish-person\pat.txt`（一行）保存
3. `node publish-api.cjs`（只走 api.github.com，不碰被墙的 github.com；传完自动删 pat.txt 并建 v0.5.0 release）

## 别人怎么装

```sh
dsh plugin --profile desktop add github:zmjjkk6011/dsh-fish-person
```

或直链（国内 git 被重置时）：

```sh
dsh plugin --profile desktop add https://codeload.github.com/zmjjkk6011/dsh-fish-person/tar.gz/refs/heads/main
```

装完加进 profile 的 `dsh.profile.bundles`，重启 dsh。

## 注意

- 这个包**不含任何私人数据**：状态、日记、记忆、轨迹都在 `~/.dsh/fish-person/` 下，是每个使用者自己的。
- 包里没有词库，体积小，网页上传不会像 fish-meme 那样卡 17 MB。
- 许可证：MIT。
