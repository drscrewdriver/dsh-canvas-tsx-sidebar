## 0.7.38 (2026-12-27)

**正式版**：与 `0.7.38-rc.1` 同构建转正（代码一致，经 rc 通道验证）。

- **DSH 0.4.0 适配（rc 预发布）**：`engines.dsh` 与 `@deepseek-ai/dsh-*` peer 上界抬到 `<0.5.0-0`；0.4.0 枚举追加到 peer 清单（tests/peer-hosts.spec.ts 同步）。

## 0.7.37 (2026-12-26)

**修复：betterSidebar 服务替换后 Canvas 报告页签与文件查看器重绑。**

- `src/client/index.tsx`：报告页签与 `fileViewer` 改经 `ctx.inject` 作用域注册；服务缺席时先坐回 native 页签，到达时移交，替换时重绑到新服务，撤回时恢复 native；bar 拒绝 `registerTab` 时保持 native 并等待后续 bar。
- 测试：新增 `tests/sidebar-service-rebind.spec.tsx`，覆盖替换重绑、缺席座位/到达移交/撤回恢复、拒绝后重试接受。

## 0.7.36 (2026-12-17)

- 宿主 0.3.0-rc.3：`dsh-client-locale` peer 枚举尾部补 `0.3.0-rc.3`（23 → 24 项）。
- 新增 `tests/peer-hosts.spec.ts` 守护枚举：格式合法、升序无重复、尾部不落后 `MIN_DECLARED_HOST`、不越过 `engines.dsh` 上界。破坏自证：移除 rc.3 → 尾部断言红；还原 → 绿。

# Changelog

## 0.7.35 (2026-12-16)

- 宿主 0.3.0-rc.2：`dsh-client-locale` peer 枚举尾部补 `0.3.0-rc.2`。

## 0.7.34 (2026-12-14)

**重打 0.7.34：0.7.13 的 tag CI 因 lockfile 未随 peer 声明重生而红。**

- pnpm-lock.yaml 随放宽后的 peer specifier 重生成：CI 的 pnpm install --frozen-lockfile 不再报 ERR_PNPM_OUTDATED_LOCKFILE。
- 代码与声明面与 0.7.13 一致。
- 验证：pnpm install --frozen-lockfile --lockfile-only 退 0；version-guard --check 退 0。

## 0.7.13 (2026-12-13)

**0.3.0-rc.1 兼容声明：宿主上界与 React peer 一并放宽。**

- 声明面：engines.dsh 上界统一到 <0.4.0-0（0.3.0-alpha.1 / 0.3.0-rc.1 放行，0.4 明确不承诺）。
- React peer 按实测判据放宽为 ^18.2.0 || ^19.0.0（无自带副本，无 ReactDOM.render / hydrate / findDOMNode / 字符串 ref / 函数组件 defaultProps 命中）。

## 0.7.10

- 设置面新增 star 快车道行（单源 _tools/star-row 生成，10 语；GitHub 单色图标 + 仓库直达链接 + 一句工程话术，整行可点，无弹窗无打断）。
- 携带 main 上未发布内容：GitHub Actions 发版流水线、npm provenance、rc 感知发布通道、peer 线枚举恢复、workflow 幂等/dist-tag 修复。
- 版本号越过 0.7.9（该 tag 与 npm 版由历史误标产生，正文未提升）。

