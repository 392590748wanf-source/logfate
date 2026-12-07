# LogFate Windows 客户端发布

## 本地运行与构建

安装依赖后可运行：

```powershell
pnpm install
pnpm start
pnpm run dist:win
```

安装包会生成在 `release/` 目录，例如 `LogFate-Setup-1.1.0.exe`。首版只构建 Windows x64 的 NSIS 安装程序；安装向导和桌面快捷方式显示“LogFate”。

双击项目根目录的 `GilFate实时预览.cmd` 可打开完整客户端的开发预览。保存网页、样式和前端脚本后，窗口会自动重载并回到当前主栏目。保存 Electron 主进程、预加载或读游戏库存的脚本后，预览会自动重启。预览账本单独存放，可通过「数据与更新」导入专门用于测试的备份。

## 发布新版本

1. 修改 `package.json` 的 `version`，例如 `1.0.2`。
2. 本地执行 `pnpm run check` 和 `pnpm run dist:win`。
3. 提交并推送代码。
4. 创建并推送同名标签：`v1.0.2`。
5. GitHub Actions 会构建安装包并发布到仓库的 Releases 页面。

发布标签须指向 `main` 的提交。网页构建和 Windows 发布会检查产物中的游戏库存入口、读取接口和相关文件。通过检查后才会发布公开版。

客户端启动后会在后台检查公开 GitHub Release；发现更新会下载并提示重启安装。

## 单独发布配方与材料资料

客户端程序和资料包使用不同版本。资料更新不需要修改 `package.json`、创建 `v1.0.x` 标签或重新安装客户端：

1. 修改配方、潜水艇、材料来源或雇员资料后，更新 `data/version.json` 的资料版本和发布时间。
2. 如新增或调整物品，需要先执行 `pnpm icons:sync` 更新 Garland Tools 图标索引。
3. 执行 `pnpm data:build` 生成带资料版本号的 `data/data-bundle-*.json` 与 `data/manifest.json`。
4. 执行 `pnpm data:check`，提交资料文件并推送 `main`。
5. Cloudflare Pages 完成部署后，客户端用户在“数据与更新 → 资料版本 → 重新检测”中确认下载并重载。

正式资料包发布至 `https://logfate.com/data/manifest.json`。客户端在正式域名不可用时会回退读取 `https://ff14-fantasy-ledge.pages.dev/data/manifest.json` 测试站资料包。资料更新只影响后续配方展示与成本预估，不会回写历史采购、制作或销售成本。

## 数据迁移与备份

网页与客户端的本地存储彼此独立。先在网页的“数据与更新”中导出 JSON，再在客户端的“数据与更新”中导入。客户端升级会保留用户目录中的账本数据；跨设备仍应通过 JSON 导出、导入迁移。

不要把导出的账本 JSON、GitHub Token 或任何密钥提交到公开仓库。
