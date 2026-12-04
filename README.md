# BigMuzzyStudy

在 Mac 上运行的英语练习网页。支持逐句播放和跟读、看图造句、填空与选择题，以及听写和错词复习。麦克风录音由本机的 Faster Whisper 处理，学习进度和错词保存在当前浏览器。

## 本机运行

本仓库提供程序代码。运行需要自备可使用的课程数据和媒体文件。课程数据、媒体、语音模型、访问密码和证书文件均由本机管理。

1. 使用 Python 3.13 创建虚拟环境并安装依赖。

   ```sh
   python3.13 -m venv engine/venv
   ./engine/venv/bin/python -m pip install -r requirements.txt
   ```

2. 将 [Faster Whisper base.en](https://huggingface.co/Systran/faster-whisper-base.en) 模型文件放到 `engine/model/`。启动程序使用本地模型。
3. 将现有个人学习包里的 `content.json`、`lines.json`、`vocabulary.json` 和 `assets/` 放到项目根目录。课程音视频目录由 `server.py` 中的 `SOURCE` 指定。
4. 双击 `打开练习.command`，浏览器会打开 `http://127.0.0.1:8765/`。关闭启动窗口即可停止服务。

手机与 Mac 连同一个私人 Wi-Fi 时，可以双击 `打开手机练习.command`。终端会显示访问地址和密码，首次使用时按提示安装和信任本机生成的 HTTPS 证书。
