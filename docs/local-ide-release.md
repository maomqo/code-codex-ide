# Code-Codex IDE for Windows

这是基于 [Code-Codex](https://github.com/Rice-dog/code-codex) 的桌面 IDE 改版。资源管理器可浏览本机盘符，文件预览和 AI 会话各自保留当前状态。代码和 Markdown 可以在窗口内编辑，支持保存与另存为。Office 文档可通过 Preview Market 的 Office Preview 扩展查看。

资源管理器顶部显示当前文件夹的路径。点击路径中的盘符或文件夹即可定位。点击地址栏空白处，或按 `Ctrl+L`、`Alt+D`，可以编辑并复制完整路径。粘贴本机文件夹或文件路径后按回车，文件夹会在树中展开，文件会在中间编辑栏打开。按 `Esc` 返回面包屑。

点击会话里的本地文件引用，可在中间编辑栏打开文件。文件使用独立标签页，切换标签时保留草稿。已打开的代码文件检测到磁盘变动时会刷新，新增行显示绿色、修改行显示蓝色，删除位置显示红线。有未保存的草稿时会提示冲突。

点击会话变更卡片里的文件，会在中间栏打开该文件。仍与磁盘内容匹配的新增行显示绿色、修改行显示蓝色。

滚动文件或把鼠标移到滚动条位置时会显示细滚动条。鼠标停在文件内容上时，按住 `Ctrl` 滚动滚轮可以缩放当前文件。

## 安装与启动

1. 安装 Windows x64 版 Codex Desktop。
2. 解压发布版 ZIP，运行 **Install-CodeCodex-IDE.cmd**。安装在当前用户目录，无需管理员权限。
3. 从桌面或开始菜单的 **Codex IDE** 打开 Codex，IDE 随窗口加载。
4. 如果安装了 Codex++，安装程序会接入桌面和开始菜单里直接指向 Codex++ 的现有快捷方式。继续从原来的 **Codex++** 快捷方式打开即可。

安装时会启动 Code-Codex IDE 的后台检测，并设置在 Windows 登录时启动检测。通过 Codex++ 管理工具启动 Codex 时，检测到官方 Codex 的本机调试端口后，IDE 会自动接入正在运行的窗口。

已经打开 Codex 时，若该窗口由带本机调试端口的启动器打开，IDE 可直接接入。通过微软商店或原生固定图标直接启动的窗口可能没有该端口，届时请关闭窗口，再从 **Codex IDE** 或接入后的 **Codex++** 快捷方式启动。要从任务栏进入，可以固定新的启动快捷方式。

安装包内置 Node.js。Codex++ 版本需要提供仅本机可用的渲染器调试端口，已部署的 Codex++ 1.2.44 使用此方式。

原版 Code-Codex 和 Code-Codex IDE 的程序目录与插件缓存各自独立。两者使用同一个官方 Codex 桌面窗口，切换版本时先关闭当前窗口，再从对应的快捷方式启动。

## 更新和卸载

更新时解压新版 ZIP，重新运行安装脚本。若当前窗口已经挂载旧版本，下次关闭后再启动会使用新的版本。

运行安装包或安装目录（%LOCALAPPDATA%\Programs\Code-Codex-IDE）中的 **Uninstall-CodeCodex-IDE.cmd**，恢复原 Codex++ 快捷方式。若 Codex 正在使用程序文件，关闭 Codex 后再运行一次即可移除程序文件。

## 0.7.26-local-ide.17 修复

微软商店版 Codex 安装在非系统盘时，Windows 可能用系统盘下的 `WindowsApps` 别名报告运行中进程的路径。旧启动器将这个路径与包的实际路径直接比较，把同一个程序判为不同的程序，并以 `CC-START-PROCESS-009` 拒绝连接。此时 IDE 菜单可能仍可见，但语言保存、预览插件加载等依赖后台连接的功能会失败。

启动器现在解析 Windows 报告的路径，并继续按官方安装路径校验进程。回归测试同时覆盖指向同一文件的目录别名和位于其他位置的同名程序。修复版已在跨盘安装的 Codex 窗口中验证语言切换及简中保存，以及 DOCX 和 PDF 预览。

此前打包脚本固定使用上游 Release 中已编译的启动器，所以仅修改本仓库的 Rust 源码，生成的 ZIP 仍会包含旧行为。现在打包脚本会从本仓库的源码编译启动器，并使用已锁定的插件目录。

## 从源码打包

在 Windows x64 上，用 PowerShell 运行 `.\scripts\package-local-ide.ps1 -Revision 17`。构建机需要 Node.js 22 或更新版本、Rust stable 和对应的 Windows x64 链接工具。使用 Rust MSVC 工具链时，需要 Visual Studio C++ Build Tools 和 Windows SDK。.NET Framework 编译器用于生成桌面启动入口和右键菜单程序。脚本会校验内置的官方 Node.js 运行时，并将 ZIP 和 SHA-256 文件写入 `artifacts/`。

发布到 GitHub Release 时上传 ZIP 和同名 SHA-256 文件。此发行包基于上游 Code-Codex 0.7.26，包含四栏 IDE、本地盘符、文件预览编辑和 Windows 启动集成。上游许可证和第三方声明随包附带。
