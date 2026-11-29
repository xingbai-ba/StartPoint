# StartPoint

> **See everything that starts with Windows — and take it back.**
>
> 看清每一个跟着开机偷偷启动的东西，想关就关，关了还能找回来。

A small Windows startup manager. It collects everything that runs at boot or logon — registry entries, startup-folder shortcuts, scheduled tasks and services — into one list, tells you how risky each item is, and lets you disable / enable / delete them. Every change is backed up first and can be restored.

Windows 开机启动项管理器。把散落在注册表、启动文件夹、计划任务、服务里的自启项收进一个列表，标出风险等级，支持一键禁用 / 启用 / 删除，所有改动先备份、可恢复。

---

## Features · 功能

- **Four sources in one list · 四类来源**
  - Registry `Run` keys (HKCU / HKLM / 32-bit) · 注册表 Run（HKCU / HKLM / 32 位）
  - Startup folders (current user / all users) · 启动文件夹（当前用户 / 所有用户）
  - Scheduled tasks (logon / boot triggers) · 计划任务（登录 / 开机触发）
  - Services (automatic start) · 服务（自动启动）

- **Risk levels · 风险分级**
  - 🔴 System critical — core Windows components (svchost-hosted services, Defender) · 系统关键
  - 🟡 Hardware driver — audio / GPU / network drivers · 硬件驱动
  - ⚪ System component — built-in Windows items · 系统组件
  - 🟢 Safe to disable — third-party apps and updaters · 可安全关闭

  Non-safe items require a confirmation before they are disabled.
  非「可安全关闭」的项，禁用前会二次确认。

- **Reversible changes · 可恢复的改动**
  Every disable / delete is recorded with its original value, so it can be restored from the backup. Disabled registry entries still show up in the list and can be re-enabled with one click.
  每次禁用 / 删除都会记录原始值，可从备份恢复；被禁用的注册表项仍会显示在列表里，一键启用。

- **Search, filter, export · 搜索 / 筛选 / 导出**
  Filter by source type, search by name or path, export a JSON or TXT report.
  按类型筛选、按名称/路径搜索、导出 JSON 或 TXT 报告。

- **Bilingual UI · 中英文界面**
  English by default, switchable to Chinese from the top-right button.
  默认英文，右上角可切换中文。

---

## Usage · 使用

1. Run `StartPoint.exe` (it will ask for administrator rights — required to read scheduled tasks and modify services).
   运行 `StartPoint.exe`（会请求管理员权限——读取计划任务、修改服务需要）。
2. Wait for the scan to finish (services and tasks take a few seconds).
   等扫描完成（服务与计划任务需要几秒）。
3. Click any row for details, then use Disable / Enable / Delete.
   点任意一行看详情，再禁用 / 启用 / 删除。

> Disabling a 🔴 system-critical or 🟡 hardware-driver item may destabilize Windows or break a device. Read the confirmation prompt.
> 禁用 🔴 系统关键 或 🟡 硬件驱动 项可能导致系统不稳定或设备异常，请看清确认框再操作。

---

## Build from source · 从源码构建

```bash
npm install
npm run dist
```

Output: `dist/StartPoint-<version>-portable.exe`

依赖：Node.js 22+ 和 Electron 45+。产物在 `dist/`。

---

## Verify it yourself · 自己验证

You don't have to trust the binary we ship:

- **Build it yourself** — `npm install && npm run dist` produces the same exe locally.
- **CI-built** — every push is built by GitHub Actions from this repository; the workflow and build logs are public: [Actions](https://github.com/xingbai-ba/StartPoint/actions).
- **Check the hash** — compare the SHA256 published in the release notes:

  ```powershell
  certutil -hashfile StartPoint-<version>-win64.zip SHA256
  ```

**About antivirus warnings.** Two different things can happen:

- **SmartScreen** shows a blue "Windows protected your PC" dialog → click *More info → Run anyway*.
- **Microsoft Defender** may silently quarantine the file and report a name such as `Trojan:Win32/Wacatac.B!ml`. That is a common false positive for unsigned Electron apps. If it happens: build from source, or submit the file to Microsoft's false-positive portal (free): https://www.microsoft.com/en-us/wdsi/filesubmission

不一定要信任我们发布的二进制：

- **自己构建** —— `npm install && npm run dist` 会在本地产出同样的 exe
- **CI 构建** —— 每次推送都由 GitHub Actions 从本仓库构建，workflow 和构建日志公开
- **核对哈希** —— 和 Release 说明里的 SHA256 比对

**关于杀毒软件拦截**，要分清两种：

- **SmartScreen** 弹的是蓝色「Windows 已保护你的电脑」窗口 → 点「更多信息 → 仍要运行」
- **Microsoft Defender** 可能直接静默隔离文件，并报出具体名字（如 `Trojan:Win32/Wacatac.B!ml`）。这是未签名 Electron 程序的常见误报。遇到的话：自己构建，或提交给微软误报入口（免费）：https://www.microsoft.com/en-us/wdsi/filesubmission

---

## Data · 数据

- Backups: `%APPDATA%\StartPoint\data\backups.json`（只保留最近 500 条 / last 500 entries）
- App cache: `%APPDATA%\StartPoint\userdata`

---

## Notes · 注意

- The executable is **not code signed** yet, so Windows SmartScreen may warn on first launch — click *More info → Run anyway*.
  程序**暂未签名**，首次运行 Windows SmartScreen 可能提示，点「更多信息 → 仍要运行」。
- This tool only reads/writes startup-related registry keys, scheduled tasks and services.
  本工具只读写启动项相关的注册表 / 计划任务 / 服务。
- Some antivirus products may flag unsigned Electron apps; this is a false positive.
  部分杀毒软件可能对未签名的 Electron 程序报警，属误报。

---

## License

MIT
