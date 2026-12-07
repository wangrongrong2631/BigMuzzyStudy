# Big Muzzy 移动离线版

移动版复用桌面练习页，并通过系统 WebView 在 App 内显示。安装包包含中英文故事与词汇的 160 个音视频、全部题库和图卡、480 段默写音频以及英语识别模型。音视频为手机版压缩副本，视频宽度最高 640 像素。App 只读取设备内的文件，保存当前设备上的学习进度和错词。课程和语音模型在安装后无需另行下载。

## Android 安装

将 `BigMuzzy-Android.apk` 传到 Android 设备，通过文件管理器打开。若系统询问是否允许该文件管理器安装应用，按系统提示操作。系统要求 Android 8 或更新版本，以及支持 WebAssembly SIMD 的系统 WebView。首次跟读时允许麦克风权限。

## iPhone 自用安装

1. 打开 `ios/BigMuzzy.xcodeproj`。在 Xcode 的 Accounts 设置登录自己的 Apple 账号。
2. 在 BigMuzzy 的 Signing & Capabilities 中启用 Automatically manage signing 并选择自己的 Team。
3. 连接 iPhone 并信任 Mac。在 iPhone 上按系统提示开启开发者模式。
4. 在 Xcode 顶部选择这台 iPhone，按 Run。App 安装完成后可以脱离 Mac 和网络使用。
5. 第一次跟读时允许麦克风权限。免费 Personal Team 签名过期后，可在 Xcode 重新安装。

iOS 需要 iOS 17 或更高版本。`BigMuzzy-iOS-unsigned.ipa` 包含完整真机构建，需要匹配目标设备的开发签名后才能安装。

- [Apple 真机运行说明](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)
- [Apple 开发者账号说明](https://developer.apple.com/help/account/basics/about-your-developer-account)

## 从源码重新打包

在仓库根目录运行以下命令。Mac 需要 Python 3.11 或更新版本、Node/npm 和支持 VideoToolbox 的 FFmpeg。Android 构建另外需要 JDK 17、Android SDK Platform 36 和 Build Tools 36.0.0。iOS 构建需要 Xcode。

```sh
python3 mobile/prepare_media.py
python3 mobile/prepare_speech.py
python3 mobile/prepare_payload.py
mobile/build_android.sh
mobile/build_ios.sh
```

如果 FFmpeg 未安装到 PATH，可以用 `FFMPEG` 指定实际可执行文件。课程音视频目录和题库应已放在仓库根目录。构建用的中间文件位于 `mobile/.build/`，APK 和 IPA 输出到 `~/Documents/BigMuzzy-Mobile-Builds`。为后续覆盖安装保留 `mobile/.build/signing/` 里的本地 Android 签名文件。
