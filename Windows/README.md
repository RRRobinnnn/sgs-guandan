# SGS 掼蛋积分板 · Windows x64 1.0.0

## 记分

Windows 10 或 11 x64 用户双击 EXE 即可。无需安装 Python。请使用新版 Edge 或 Chrome 作为默认浏览器。

1. 确认入口来自可信来源。未签名构建可能触发 Windows SmartScreen，使用前可按发布方提供的 SHA-256 核对文件。
2. 启动后保留「SGS 掼蛋积分板」小窗口，浏览器会自动打开。若浏览器已关闭，点「打开积分板」即可返回。不要把负责人地址发给其他人。
3. 首次打开会有示例学期。新建自己的空白学期，添加固定双人队，选日期、桌号和两支队伍即可开桌。成绩自动保存，可从榜单导出 Excel。
4. 本机管理员入口只监听 `127.0.0.1` 的临时端口。需要同一局域网手机记分时，由负责人主动选择私网地址并开启手机接入。每桌只分享本桌的二维码。若学校网络禁止设备互访，请让各桌用「联网联赛」加入社团共用的在线学期。
5. 收桌后核对手机是否还有待交记录，再点小窗口的「退出积分板」并确认。关闭浏览器标签不会结束服务。再次启动会更换临时管理员链接和桌码。

「数据文件夹」指向 `%LOCALAPPDATA%\SGSGuandan\MVP`。成绩在 `scorebook-v1.json`，历史快照在 `snapshots`。需要迁移时，退出程序后将整个文件夹安全备份。替换同版本格式的 EXE 不会替换成绩。

需要跨网络同步时，在浏览器页面选择「联网联赛」并输入社团邀请码。共享联赛与本机积分册分开。加入联赛不会上传本机名单或比分。共享设备离开前先确认所有提交已收到回执，再退出登录。

## 构建

在项目根目录运行。构建机需要 Python 3.9 以上、Clang 和 LLVM 的 lld-link。未在 PATH 找到 lld-link 时会尝试现有 Rust 工具链。目标用户无需任何编译工具。

```sh
python3 -I -B Windows/build.py --smoke SGS-Guandan-Windows-x64.exe
```

脚本拒绝覆盖已有输出。首次构建从 [Python 3.14.11 官方发布页](https://www.python.org/downloads/release/python-31411/) 对应的 [Windows x64 嵌入包](https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip) 下载运行环境。也可以加 `--python-zip /path/to/python-3.14.11-embed-amd64.zip` 离线构建。两条路径都严格验证 SHA-256。

```text
52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964
```

构建脚本只打包列入清单的应用文件和经摘要校验的官方 Python（含 LICENSE.txt）。它会拒绝符号链接、空文件和带有常见凭证或本地用户路径特征的应用文件。请保留 `--smoke`，核对打包资源与服务公开清单一致。图标来自同项目的 SGS 标志。每次启动时程序创建独立临时目录，退出只清理本次创建的运行文件。

## 验证

构建时会检查成品 PE 的 x64 架构、入口点、函数展开记录、节区对齐、系统 DLL 导入、图标和程序清单。打包器还会读回启动器的文件表，对照每个 UTF-16 文件名、偏移量、长度、内嵌内容及运行组件架构。运行包放在只读数据节，图标和程序清单放在资源节。

`--smoke` 在构建机器的隔离文件夹启动回环服务，核对联网脚本、连接地址、33 张 WebP、镜头数据、四支虚构队伍、双桌权限、四局得分、重试去重、冲突拒绝、Excel 内容、重启持久化和旧令牌失效。Mac 上此步骤使用本机 Python。最终验收还要在 Windows 上启动成品 EXE。

Windows 上使用 PowerShell 实测成品。可选 `-Sha256` 参数接收期望的 64 位哈希值。

```powershell
& './Windows/test-windows.ps1' -Exe './SGS-Guandan-Windows-x64.exe'
```

脚本在含中文和空格的临时目录里启动 `EXE --self-test`。自测使用独立的环境变量和系统目录搜索路径，创建并销毁隐藏的 Win32 控制窗，不打开浏览器，不读取已有积分册，不访问公网。验证脚本核对本次测试回执、内置 Python 版本及比分，最后检查临时目录为空。退出码 10 至 14 分别表示启动参数、资源、临时目录、写入文件或启动进程失败。退出码 15 表示内置 Python 子进程返回 `0xc000007b`。默认浏览器自动打开、同一 Wi-Fi 下真实手机扫码、线上服务和关闭窗口后的停服还需单独验收。

## 手动验证候选版

将 `v1.0.0-r2` 的候选文件命名为 `SGS-Guandan-Windows-x64.exe`。在 GitHub Actions 手动运行 `Verify Windows x64 candidate v1.0.0-r2`，填写来自构建机的 64 位 SHA-256。也可以从仓库根目录通过 GitHub CLI 启动。

```sh
gh workflow run windows-candidate.yml -f sha256="$EXPECTED_SHA256"
```

该工作流在手动触发时启动 Windows x64 运行器，只读获取校验脚本和指定的候选 EXE。通过自测后，在临时目录启动正常程序，检查可见控制窗、三个按钮、体验学期和正常退出。测试不读取浏览器地址，无法确认默认浏览器的交互。当前验证入口为 [windows-candidate.yml](../.github/workflows/windows-candidate.yml)。
