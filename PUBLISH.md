# 发布到 GitHub

## 现状

| 项 | 值 |
| --- | --- |
| 包目录 | `D:\ANDYVPN\fish-person\dsh-fish-person`，version **0.4.0** |
| 本地仓库 | 已 init / commit / tag `v0.4.0`，**只差 remote** |
| tarball | `dsh-fish-person-0.4.0.tgz`（很小，几 KB） |
| 体积 | 无词库、无二进制，纯代码（5 个文件），网页上传毫无压力 |

## 方式一：网页上传（不用 token，最快）

1. <https://github.com/new> → Repository name 填 `dsh-fish-person` → Public → **不要**勾 README → Create repository
2. 新仓库页点 **uploading an existing file**
3. 把 `D:\ANDYVPN\fish-person\_upload\dsh-fish-person` 里的**全部内容**拖进去（lib/、package.json、cordis.patch.yml、README.md、PUBLISH.md 等）
4. 底部 **Commit changes**

## 方式二：token 推（带 tag 和提交历史）

1. <https://github.com/settings/tokens/new> → Note 随便 → 7 days → 勾 `repo` → Generate → 复制
2. 粘进 `D:\ANDYVPN\fish-person\dsh-fish-person\pat.txt`（一行）保存
3. 双击 `publish-from-file.cmd`

脚本会：建仓库（已存在就跳过）→ 推 main → 推 tag `v0.4.0` → 把 remote 改回不带 token 的地址 → 删掉 `pat.txt`。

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

- 这个包**不含任何私人数据**：状态、日记、记忆都在 `~/.dsh/fish-person/` 下，是每个使用者自己的。
- 包里没有词库，体积小，网页上传不会像 fish-meme 那样卡 17 MB。
- 许可证：MIT。
