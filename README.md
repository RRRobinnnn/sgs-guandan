# SGS 掼蛋积分板

两人固定搭档，每桌一部手机。点头游所在队，再点搭档名次。一场社团活动通常打四小局，打完也能续局。学期榜按有效小局累计，记住对手、日期、桌号和更正记录。

[加入联网联赛](https://sgs-guandan-league.vastolive25.chatgpt.site/) · [下载 Mac 和 Windows 版](https://github.com/RRRobinnnn/sgs-guandan/releases/latest) · [备份与恢复](云服务/学期备份.md) · [迁到自有服务器](云服务/迁移/README.md)

![体验学期的 3D 记分牌，演示数据](美术/赛场预览.jpg)

## 今天怎么打

- **跨网络**　用手机或电脑打开上方入口，粘贴社团发的码。桌面端也可以点「联网联赛」。记分员可以登记搭档、开桌、记分。观众看比分和榜单。先核对学期名和桌号。
- **同一局域网**　要把成绩只保存在自己的电脑上，用本机积分册开桌并按提示开启「同网记分」。每桌只扫本桌的码，记分期间电脑保持运行。网络隔离时改用联网联赛。
- **独自试用**　打开桌面端的体验学期，试试转动牌架、点击分牌、切换经典版和 3D 赛场、回放对局或启动招新放映。正式使用时新建学期。体验、本机和联网的数据分别保管，程序不会自动上传本机名单。
- **共享一台电脑**　每位记分员可在「联网联赛」填写本窗口署名。署名用于核对，无法证明持码人的真实身份。结束前确认没有待交回执，再退出登录。不要出借管理员窗口。

## 算分和核对

默认按头游、二游、三游、末游分别记 5、3、2、1 分，同队相加。

| 头游的搭档 | 头游队 | 对手 | 分差 |
| --- | ---: | ---: | ---: |
| 二游 | 8 | 3 | 5 |
| 三游 | 7 | 4 | 3 |
| 末游 | 6 | 5 | 1 |

每局发出 11 分。四个有效小局合计 44 分，全学期所有参赛队净胜分之和应为零。新学期还可选择头游 4 分或 6 分，校验总数随规则变化。头游 4 分、搭档末游时双方 5 比 5。总分相同并列。出勤有差距时，可以再看「局均净胜分」和有效局数。

同桌若两人同时交同一局，只收先成功的一份。收到冲突提示后核对本桌记录，登记错了就更正。网络不稳且未收到回执时，点「用原编号重试」，不要另开一局。更正、作废和恢复后全榜重算。

## 安装

| 平台 | 下载与启动 |
| --- | --- |
| macOS 13+，Apple Silicon / Intel 双架构 | 打开 `SGS-Guandan-1.0.0-macOS.dmg`，拖入「应用程序」，弹出磁盘后启动 |
| Windows x64 | 运行 `SGS-Guandan-Windows-x64.exe`，保留启动窗口。使用新版 Edge 或 Chrome |

Mac 使用本地签名，未获 Apple 公证。Windows 未作 Authenticode 签名。可用 Mac 的 `shasum -a 256` 或 Windows 的 `Get-FileHash -Algorithm SHA256` 对照发布页的 `SHA256SUMS.txt`。若学校策略限制安装，直接用联网页即可。

## 社团管理员

1. 在已配置管理员凭据的 Mac 选择「联网联赛」→「使用本机管理员身份」。新建或选择目标学期并设为社团当前学期。公共下载不会带上管理员凭据。
2. 点「在线 · 管理员」，分别生成记分员和观众邀请码。通过私下渠道发送。持码社员可见联赛名单和其他学期，建议全员使用昵称。需要停用时撤销或换码。
3. 确认每桌没有待交记录，核对小局数和总分。在「在线学期备份与恢复」逐学期导出 JSON，另存一份到受控位置。Excel 便于老师查阅，恢复用 JSON。恢复会创建新学期，原学期保持原样。恢复的副本对持码成员可见。
4. 排名和核分始终按规则计算。云端 AI 分析由管理员发起，先预览去姓名的统计。API 用量另计。两家都配置后优先使用 OpenAI，亦可选择 DeepSeek。不要向发布包或 Git 仓库写入 API 密钥、管理员凭据、社团邀请码和备份文件。

## 运行和迁移

将[离线核账页](云服务/迁移/离线核账.html)用 GitHub 文件页的 Download raw file 下载到电脑，再用浏览器本地打开。选择原备份即可重算学期榜，选择恢复后导出的第二份文件可[逐局核对迁移结果](云服务/学期备份.md)。不需要安装应用或连接公网。

跨网测试分别用这台开发用 Mac 和另一网络的 Windows 托管主机跑了[网页端](https://github.com/RRRobinnnn/sgs-guandan/actions/runs/52062354277)与[桌面端](https://github.com/RRRobinnnn/sgs-guandan/actions/runs/52065360905)。同桌同局只保留一份提交，断线后回执丢失按原编号重试。手机宽度通过浏览器模拟。Mac 桌面互测用发行版页面、隔离的原生 WebKit 窗口和模拟前台可见性。Windows 从公开发行页下载 EXE 后启动。

公开站点由 ChatGPT Sites 托管，联赛读写由 Worker 和持久 D1 数据库处理。页面按版本定期查询更新。运营者电脑关机后，在线成员仍可通过服务地址使用。代码回滚不会回滚数据库。按 [Sites 官方说明](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites)，托管免费至 2027 年 1 月 31 日，此后价格待定。发布与编辑使用 ChatGPT 用量。建议长期联赛提前迁移。

社团自有 Cloudflare 账户可参考 [Workers 定价](https://developers.cloudflare.com/workers/platform/pricing/)、[D1 定价](https://developers.cloudflare.com/d1/platform/pricing/) 和 [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)。当前免费额度每天 10 万次 Worker 请求、D1 读 500 万行和写 10 万行，D1 免费总存储 5 GB。Workers 付费计划每月至少 US$5，超量另算。上述额度对应自行开设的账户。参见[实际演练脚本与切换步骤](云服务/迁移/README.md)。

## 从源码构建

[Mac 与 DMG](启动器/构建.md) · [Windows 与打包自检](Windows/README.md) · [联机事务和权限](联机引擎/README.md) · [镜头与渲染](美术/README.md)

本机服务与计分测试使用 Python 3。联机模拟测试使用带有内建 SQLite 的 Node.js 22.13+。浏览器和图像检查另需 Playwright、Chromium 和 sharp。客户端资源随源码提供，普通构建无需 Blender。

```sh
python3 -B -m unittest discover -s 测试
node --test 联机引擎/test-engine.mjs 测试/online-snapshot.mjs 测试/advisor-worker.mjs
```

部署自己的联赛时，使用迁移工具生成独立的服务、访问凭据及对应的新客户端。直接构建仓库里的默认客户端将指向上方公开站点。
