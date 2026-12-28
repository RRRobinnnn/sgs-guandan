# SGS 联机记分引擎

每个独立的 D1 数据库对应一个社团，按北京时间记录。Worker 只需导入 `engine.mjs`。测试脚本使用虚构数据和内存 SQLite，不随 Worker 部署。

## 接入

1. 用 `schema.sql` 建立四张表。迁移只含建表语句，用独占一行的 `--> statement-breakpoint` 分隔。
2. 绑定 `env.DB` 和 `env.SGS_OWNER_HASH`。后者为高强度随机负责人码的 UTF-8 字节经 SHA-256 计算所得的 64 位小写十六进制摘要。使用安全配置存放摘要。客户端用 HTTPS 的 `X-SGS-Invite` 请求头提交邀请码，入口 Worker 转成内部 `Authorization: Bearer <code>`。可选邀请链接把码放在 `#join=` 片段中，浏览器读取后清空。链接等同邀请码，请私下传递。勿写入查询参数、访问日志或源码。
3. 将下列路由的原始请求交给 `await league(request, env)`，直接返回其 Response。独立验权可调用 `await role(request, env)`，返回 `owner`、`editor`、`viewer` 或 `null`。

首次由负责人读取时，服务会创建一个无名单、无比分的正式「新学期」。默认 5 / 3 / 2 / 1，首次记分前可把头游改为 4 或 6。有效局的两队总分固定为头游分值加 6。榜单只统计有有效成绩的队伍，累计同分并列。

| 接口 | 约定 |
| --- | --- |
| `GET /api/read?term=…&after=…` | 不填 term 时读负责人选定的学期。初次或切换学期时省略 after。原学期轮询带上上次的 rev，未变化时返回 unchanged 标记。 |
| `POST /api/write` | JSON 字段兼容本机 Book 的 op、term、req 及操作所需参数。成功返回完整学期视图。每次新操作使用独立的 16 至 64 位小写十六进制 req。 |
| `GET /api/receipt?req=…` | 仅负责人或记分员，按原请求号核对是否已提交，仅返回 committed。返回 false 时仍需排除在途请求。 |
| `GET /api/invites` | 仅负责人，返回 editor 和 viewer 各自的 active、updated。 |
| `POST /api/invites` | 仅负责人，JSON 传 role 和 op。角色限 editor、viewer。issue 发放，rotate 更换，revoke 撤销。每个角色同一时刻只有一个有效码。发放和更换时仅当次返回明文 code，丢失时请主动更换。 |

负责人能管理全部学期、规则、队伍、桌次和回收站。记分员可用 `teams/open/quickPair/round/add/batch/edit/void/restore/close`，覆盖所有开放桌。已收桌的修改和重开由负责人处理。只读成员能看各正式学期的队员昵称和对局，对外分享前应使用合适的昵称。回收站只对负责人显示。此模块未提供单桌密钥、文件导入导出或 AI 请求。

综合赛的 `clubRoster` 和 `unified.players` 使用相同的姓名。仅负责人能用 `POST /api/write` 提交 `op=rosterVisibility`，请求须带 `term`、`rev`、`req` 和布尔值 `publicPlayerNames`。保存后修订号递增，已打开的观众页面自动同步。关闭后，访客和只读观众看到社员代号，记分员仍按姓名登记。

开启后，公开赛况展示名册中身份为社员的姓名。指导老师、未关联的选手、旧队名和签名不在公开范围内。管理员编辑名册时请只填姓名。原始 `members`、名单编辑和完整备份仅供负责人使用。新空白学期、恢复的归档与导入的备份使用代号。复制本学期名单或清空成绩保留名单时沿用其姓名显示设置。

## 一致性与容量

每桌操作提交当前 version。需要全局核对的归档、恢复和清空提交 rev。添加单局或补录可附 targetDay，若与桌次日期不一致则拒绝写入。跨日期记分时由界面先提示确认，再传已确认的日期。

写入用版本条件更新，学期内容和操作回执在同一个 [D1 批次事务](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) 内提交。网络中断时保留原请求和原身份重试。已成功的请求会返回对应学期的最新视图。若收到 409，请先核对当前成绩或回收站，避免换新编号重复提交。接口错误统一返回 `{error: 中文提示}`。

单次请求最大 128 KiB。每个学期最多 200 支在用队、500 支名单内队伍、4000 桌，每桌最多 256 局。社团最多保留 100 个学期，含已归档学期。所有记分员合计每自然分钟最多成功提交 360 次。公开入口仍应按需要限制访问频率。

每个学期连同其赛程及队伍、桌次回收站共用一行，按 [D1 容量限制](https://developers.cloudflare.com/d1/platform/limits/) 留出余量，上限为 1,900,000 个 UTF-8 字节。达到容量前应另开学期。操作回执独立存储。大规模长期使用需另行规划容量和备份。

## 离线复核与回退

在本目录用支持 `node:sqlite` 的 Node 22.13 或更新版本运行 `node --no-warnings --test test-engine.mjs`。测试中强制多个请求读到同一版本后才允许提交，并模拟撤销邀请码和写回执失败。全程不启动网络服务。

撤回联机功能时，先停用 Worker 中的路由或回退到兼容的 Worker 版本，保留已有数据表及备份。这里的建表语句可重复执行，不会清空已有联赛。
