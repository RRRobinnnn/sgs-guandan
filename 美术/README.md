# 3D 赛场制作

客户端自带离线资源。赛场用固定机位的 Cycles 画面、标定数据和实时画布合成。水平拖动选取不同机位，推进镜头沿相机轨迹切换。每张底图都没有固定比分，应用按相机投影画入当前牌面和队名，并沿装订环模拟翻动。桌面有 33 个横向机位与 30 个推进机位，网站为节约流量保留 9 个横向机位及整段推进。没有自由漫游控制。

- `afternoon.png`、`clubroom.png` 和 `medals.png` 是原始场景美术。游戏桌、窗口和布料属于固定背景。`服务/static/` 内含已压缩的静态图、分牌序列及标定数据。
- `score-studio.py` 建立牌架、底座、每页纸张、铆钉、金属环、灯光和接触影。校准时检查四张纸的投影坐标与桌面点击区域是否一致。白纸的模型坐标系由 `tabletop.js` 读取。
- `cutaway.py` 用同一场景渲染近景，`press.mjs` 绘制牌面纹样。招新放映中这一段为 104 帧，其他比分和回合由 `live.js` 按时间线绘制。静音、减少动态效果及经典模式可以独立选择。

## 重新渲染

以下命令在源码根目录运行。使用 Blender 5.3、Node 22、sharp、Python 3 和 ffmpeg。Blender 命令可换成 macOS 应用包内的可执行文件。非 Apple GPU 的机器请去掉 `--metal`。输出写到新的临时目录，确认无误再替换对应资源。重新渲染耗时长，需要充足的磁盘空间。

```sh
npm install --ignore-scripts=false
work="$(mktemp -d)"
mkdir "$work/out"
angles="$(python3 -c 'print(*(i*1.125 for i in range(-16,17)))')"
# 在 Bash 中展开每个角度
blender -b --factory-startup -noaudio --python-exit-code 4 -P 美术/score-studio.py -- "$work/ivory" --metal --size 1740 --samples 32 --yaw $angles
node 美术/pack-scorer.mjs "$work/ivory" "$work/out"
blender -b --factory-startup -noaudio --python-exit-code 4 -P 美术/score-studio.py -- "$work/in" --metal --size 1480 --samples 32 --approach 30 --name approach
node 美术/pack-approach.mjs "$work/in" "$work/out"
node 美术/press.mjs "$work/cut"
blender -b --factory-startup -noaudio --python-exit-code 4 -P 美术/cutaway.py -- "$work/cut" --metal --size 1920 --samples 48
ffmpeg -framerate 24 -i "$work/cut/close-%03d.png" -vcodec h264_videotoolbox -b:v 9M -movflags +faststart -pix_fmt yuv420p -an "$work/out/cutaway.mp4"
ffmpeg -framerate 24 -i "$work/cut/close-%03d.png" -vf scale=1152:648 -vcodec h264_videotoolbox -b:v 1100k -movflags +faststart -pix_fmt yuv420p -an "$work/out/cutaway.web.mp4"
```

非 Mac 版 ffmpeg 可使用其支持的 H.264 编码器。完整片段放入 `服务/static/cutaway.mp4`，轻量版放入 `云服务/cutaway.web.mp4`。本机实测可执行 `bash 测试/webkit.sh --display`，保持屏幕解锁和窗口可见。后台运行请去掉 `--display`，该模式用计时器辅助测试翻牌、命中和导出，不测实际前台帧率。
