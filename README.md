# BigMuzzyStudy

在 Mac 上运行的英语练习网页。支持逐句播放和跟读、看图造句、填空与选择题，以及听写和错词复习。麦克风录音由本机的 Faster Whisper 处理，学习进度和错词保存在当前浏览器。

## 本机运行

本仓库提供程序代码。课程音视频、题库、图卡和听写素材可以从课程 Release 下载。访问密码和证书由本机生成，后续语音识别在本机运行。

1. 使用 Python 3.13 创建虚拟环境并安装依赖。

   ```sh
   python3.13 -m venv engine/venv
   ./engine/venv/bin/python -m pip install -r requirements.txt
   ```

2. 双击 `下载语音模型.command`，从 [GitHub Release](https://github.com/wangrongrong2631/BigMuzzyStudy/releases/tag/speech-model-base-en) 下载并校验 Faster Whisper base.en，安装到 `engine/model/`。首次下载需要联网。
3. 下载 [新版练习包 practice-pack-v2.zip](https://github.com/wangrongrong2631/BigMuzzyStudy/releases/download/course-media-v1/practice-pack-v2.zip) 和 [课程 Release](https://github.com/wangrongrong2631/BigMuzzyStudy/releases/tag/course-media-v1) 中需要的音视频分包，解压到项目根目录。新版涵盖 12 集，每集 20 道小测题。练习包会还原 `content.json`、`lines.json`、`vocabulary.json` 和 `assets/`，音视频分包会还原 `【8】Big Muzzy 玛泽的故事` 文件夹。已经放在 Downloads 的同名课程文件夹也可以继续使用。
4. 双击 `打开练习.command`，浏览器会打开 `http://127.0.0.1:8765/`。关闭启动窗口即可停止服务。

手机与 Mac 连同一个私人 Wi-Fi 时，可以双击 `打开手机练习.command`。终端会显示访问地址和密码，首次使用时按提示安装和信任本机生成的 HTTPS 证书。

## iOS 和 Android 离线版

[移动端构建与安装说明](mobile/README.md)涵盖将课程、练习资料和离线语音模型打进 App，以及在 iPhone 和 Android 设备上自用安装。
