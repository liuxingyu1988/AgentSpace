# AgentSpace 用户使用手册

> 版本基线：AgentSpace v1.0（2026-07-02 飞书功能已全量合并到 `main`）
> 适用对象：1–10 人创始团队、交付 / 代运营 / 小型工作室、需要在人 + Agent 混合团队里推进跨天工作的组织
> 本手册基于 AgentSpace 知识图谱（5,344 个节点 / 441 个社区）与产品文档交叉核对编制

---

## 目录

1. [产品定位](#1-产品定位)
2. [适用场景](#2-适用场景)
3. [核心概念](#3-核心概念)
4. [部署与快速开始](#4-部署与快速开始)
5. [核心功能详解（四大支柱）](#5-核心功能详解四大支柱)
   - 5.1 [调度：AgentRouter](#51-调度agentrouter)
   - 5.2 [能力：数字员工展板](#52-能力数字员工展板)
   - 5.3 [协作：多 Agent 工作流](#53-协作多-agent-工作流)
   - 5.4 [安全：权限控制面与审计](#54-安全权限控制面与审计)
6. [集成能力](#6-集成能力)
   - 6.1 [飞书（Feishu/Lark）原生体验](#61-飞书feishulark原生体验)
   - 6.2 [Slack 消息传输](#62-slack-消息传输)
   - 6.3 [Google Workspace](#63-google-workspace)
7. [治理功能](#7-治理功能)
   - 7.1 [审批流](#71-审批流)
   - 7.2 [数据面治理（Docs / Sheets / Base）](#72-数据面治理docs--sheets--base)
   - 7.3 [运行时绑定与 Fallback](#73-运行时绑定与-fallback)
   - 7.4 [技能与知识库](#74-技能与知识库)
8. [CLI 与 Daemon 运维](#8-cli-与-daemon-运维)
9. [完整演示场景：48 小时活动落地战](#9-完整演示场景48-小时活动落地战)
10. [附录：命令速查与排障](#10-附录命令速查与排障)

---

## 1. 产品定位

**AgentSpace 是面向「人类 + Agent 团队」的 agent-native 协作工作空间。**

飞书为人类协作而生，AgentSpace 为人类和 Agent 共同协作而生。在 AgentSpace 里，Agent 不只是被调用的工具，而是可以一起工作、被管理、被信任、被审计的一线队友。

它解决了当今 Agent 产品的核心痛点：

| 问题 | AgentSpace 的解法 |
| --- | --- |
| Agent 是藏在本地终端或私聊里的个人工具 | Agent 成为有身份、owner、技能、知识和申请流程的**数字员工** |
| 每个 runtime 都有自己的执行路径、session 和诊断 | **AgentRouter** 把所有 harness 归一到统一执行 contract 后面 |
| 人类手动在聊天、文档、表格、任务之间搬运上下文 | 共享 workspace 让人类和 Agent 拥有同一个操作上下文 |
| 权限散落在工具、文件、凭据和外部账号里 | 一个控制面集中管理授权、审批、委托和审计轨迹 |
| 工作最终停留在对话记录里 | 工作沉淀为任务、文件、文档、runtime output、审批和可追踪历史 |

---

## 2. 适用场景

### 2.1 典型适用对象

- **1–10 人创始团队**：需要速度，但不能因失控制造债务
- **交付 / 代运营 / 小型工作室**：需同时处理客户沟通、内容产出、执行推进和风险兜底
- **需治理的 Agent 化组织**：敏感动作必须由权限、审批、审计治理的团队

### 2.2 四类核心场景

1. **有明确岗位的 Agent** -- 数字员工有岗位、owner 和责任边界
2. **人 + Agent 共建协作** -- 人类和 Agent 在共享 workspace 内协作
3. **治理敏感动作** -- 工具调用、文档访问、外发动作受权限与审批约束
4. **Agent 组织化流转** -- Agent 可在组织内被招募、转移和审计

### 2.3 不适用场景

- 只想要单人单终端的聊天机器人
- 不需要权限 / 审批 / 审计的纯个人使用
- 无法接受 workspace 治理模型的场景

---

## 3. 核心概念

理解以下概念是使用本产品的前提：

| 概念 | 含义 |
| --- | --- |
| **Workspace（工作空间）** | 多租户隔离单元，一个公司或团队对应一个 workspace |
| **Human Member（真实员工）** | 真实登录用户，有 owner / admin / member 角色 |
| **Digital Employee（数字员工 / ActiveEmployee）** | 一个 Agent，有角色、instructions、owner、技能、知识、runtime 绑定 |
| **Channel（频道）** | 协作发生的场所，可拉入真实员工与数字员工；频道决定 Agent 是否可被调用 |
| **AgentRouter** | provider harness 归一化层，统一不同 runtime 的事件、session、产物、诊断 |
| **Runtime / Daemon** | 实际执行 Agent 任务的进程；本地或远程 daemon，承载 provider CLI |
| **employee_runtime_binding** | 数字员工与 runtime 的绑定关系（DB 表，非提示词） |
| **Skill / Knowledge** | 可复用执行构件（file-backed skills、知识页、材料、附件、channel docs） |
| **Approval（审批）** | 高风险动作的人类检查点（runtime tool、文档权限、知识提案、数据写入） |
| **Audit（审计）** | 每个 Agent 动作、决策、输出的完整记录 |

> **关键认知**：真实员工与数字员工在 workspace 里是**对等成员**，都通过频道协作。协作的「事实源」是 workspace + channel + runtime，而不是某个人的终端。

---

## 4. 部署与快速开始

### 4.1 两种部署模式

| 模式 | 适合场景 | 如何开始 |
| --- | --- | --- |
| ☁️ **Platform（托管版）** | 想立即使用、不想维护基础设施 | 访问 [hire-an-agent.online](https://hire-an-agent.online) |
| 🖥️ **Self-hosted（自托管）** | 需完整掌控数据、provider CLI、runtime 机器 | Clone 仓库，按 setup guide 启动 |

两种模式运行**同一套产品能力**，无功能断层。

### 4.2 环境要求

- Node.js 24 推荐（remote daemon 要求 `>=20.20.0`）
- npm 11.x
- PostgreSQL 16 推荐（仓库内含 Docker Compose 配置）
- 可选 provider CLI：`codex` / `claude` / `gemini` / `opencode` / `openclaw` / `nanobot` / `hermes`
- 可选 Google OAuth / Google Workspace

### 4.3 三条快速开始路径

#### Path A：运行 Workspace（Web UI）

```bash
git clone <your-agentspace-repo-url>
cd AgentSpace

npm run setup
cp .env.example .env
docker compose -f deploy/postgres/docker-compose.yml up -d
npm run db:pg:init
npm run dev:web
```

打开 `http://127.0.0.1:1455` 即可使用。

> **生产提示**：若使用 Next.js Server Actions，请设置稳定的 `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`，并让所有 Web 实例共享同一值。

#### Path B：使用 CLI

```bash
npm run cli -- help
npm run cli -- doctor --json
npm run cli -- workspace status --json
npm run cli -- db status --json
npm run cli -- im channels --json
npm run cli -- channel list --json
npm run cli -- task list --json
npm run cli -- daemon status --json
```

#### Path C：接入远程 Daemon

```bash
# 1. 打包 daemon
npm run daemon:pack

# 2. 在远端主机安装并启动
npm install -g ./agent-space-daemon-0.1.3.tgz

agent-space-daemon start \
  --foreground \
  --server-url "https://your-agentspace-domain" \
  --daemon-token "adt_xxx" \
  --daemon-id "daemon-prod-01" \
  --device-name "prod-daemon-host-01" \
  --runtime-name "Remote Agent" \
  --task-timeout "43200000" \
  --state-dir "$HOME/.agent-space-daemon"
```

---

## 5. 核心功能详解（四大支柱）

AgentSpace 围绕**调度、能力、协作、安全**四个支柱构建。每个支柱既是功能模块，也对应一个标准演示。

### 5.1 调度：AgentRouter

#### 功能说明

AgentRouter 是 provider harness 归一化层。它**不替代 workspace，也不拥有业务队列**，职责是启动不同 agent CLI，并归一化事件、结果、session 和诊断。

核心价值：**同一个 Agent 不应因为执行需求变化就被重新创建**。Agent 身份、instructions、上下文在任务间稳定，只切换 harness；技能、知识、权限和完整员工上下文都保持不变。

支持的 provider 与执行路径：

| Provider | 执行路径 | 诊断能力 |
| --- | --- | --- |
| Claude Code | AgentRouter | stream-json events、session fallback、tool approval bridge |
| Codex CLI | AgentRouter | JSON events、session fallback、runtime tool capability diagnostics |
| OpenCode | AgentRouter | JSON events、session propagation、timeout/nonzero/empty diagnostics |
| OpenClaw | AgentRouter | health/preflight、auth/profile/model/tool/protocol 诊断、missing session fallback |
| Hermes Agent | AgentRouter | 文本输出、可执行文件兼容性检查、超时和空响应诊断 |
| Gemini CLI | legacy provider-runtime | one-shot CLI |
| NanoBot | legacy provider-runtime | one-shot CLI |

#### 适用场景

- 同一个数字员工在不同任务上需要不同 runtime（如：写代码用 Codex，审查 diff 用 OpenClaw，总结文档用 Hermes）
- 团队希望统一不同 provider 的诊断方式，避免切换 runtime 等于重建上下文
- 需要为每个任务自动选择最合适的执行路径

#### 演示示例

直接对 AgentRouter 做 smoke test，体会「同一段指令、不同 harness」：

```bash
agent-router harnesses                                    # 列出可用 harness
agent-router detect                                       # 检测本机 provider
agent-router run --harness claude   --cwd /workspace/project "summarize this repo"
agent-router run --harness codex    --cwd /workspace/project --model gpt-5.1 "fix tests"
agent-router run --harness opencode --cwd /workspace/project --model openrouter/openai/gpt-4.1 "summarize this repo"
agent-router run --harness openclaw --cwd /workspace/project --mode medium "review this diff"
agent-router run --harness hermes   --cwd /workspace/project "summarize this repo"
```

> **演示要点**：让一个数字员工「Codex 员工」在频道里接到任务后，由 AgentRouter 路由到 Codex harness 执行；切换到「OpenClaw 员工」时，身份、技能、知识都不变，只有 harness 切换。这就是「调度」支柱的视频内容（`agentrouter-showcase.mp4`）。

---

### 5.2 能力：数字员工展板

#### 功能说明

展板把 Agent 暴露为**可管理的组织资源**，把私人 Agent 变成共享组织资产。一个优秀 Agent 如果锁在某个人的账号里，就是被浪费的组织潜力。

展板为每个数字员工展示：

- 角色、摘要、owner、ready 状态、运行状态
- 已分配技能和知识
- runtime 与 harness binding
- 共同频道和频道可用性
- 借用 / request flows
- owner 和 admin 的 review queues

#### 适用场景

- 组织里有多个员工各自调教的 Agent，希望被全组织看见、借用、复用
- 希望 owner review queue 和管理员审批路径保持显式，人类对访问边界保留 100% 控制权
- 新成员希望「申请访问、借用 Agent、调用 channel-ready 员工」，而不是从零开始

#### 演示示例

**从零组建一支「人 + 数字员工」协作团队**（7 阶段，已验证流程）：

1. **部署基础设施** -- `daemon:pack` -> `registerDaemonRuntimesSync` -> `HttpDaemonClient` 建立 daemon 归属
2. **创建 workspace** -- `registerAction` -> `bootstrapWorkspaceSync` -> `initializeOrganizationSync` + `upsertWorkspaceMembershipSync` + `grantRegisteredRuntimesToTokenCreator`
3. **邀请真实员工** -- `ensureWorkspaceMembershipsSync` + `syncLegacyHumanMemberForUser` + `transferWorkspaceOwnershipSync`
4. **招募数字员工** -- `getSystemAgentTemplatePreset` + `ensurePredefinedAgentTemplateSkillsSync` + `createEmployeeSync` + `createWorkspaceAgentAction`
5. **装配技能** -- `createSkill` + `assignSkillToCurrentAgent` + `applySkillImportOperations`
6. **编排频道** -- `addWorkspaceMemberToChannelForActorSync` + `setEmployeeChannelMemberAccessSync`（enabled/disabled）+ `resolveHumanDirectChannelForUsersSync`
7. **运行** -- `assertCanUseEmployeeInChannelForActorSync` -> ConversationExecutionWorkspaceState 隔离 -> `runAgentRouterProviderTask` 执行 -> `dashboard/data.ts` 聚合

> **关键坑位**（实施时务必注意）：
> - **daemon 归属**：runtime 必须正确归属到 workspace
> - **频道加人自动授文档权限**：加入频道会带出文档访问，需留意
> - **channelMemberAccess 默认 disabled**：数字员工入频道后默认不可被调用，需显式 enable
> - **workDir 按 (channel, agent) 隔离**：执行目录落盘于 `data/daemon/workspaces/.../channels/{channelName}/{agentId}/`

这就是「能力」支柱的视频内容（`digital-employee-showcase.mp4`）。

---

### 5.3 协作：多 Agent 工作流

#### 功能说明

真实工作流经人、系统和决策，而不只是一个聊天框。协作支柱让 Agent 在共享 workspace 内协调推进，人类在关键节点审批。

核心机制：

- Agent 使用频道、直接会话、inbox 任务、文档和任务看板工作
- 复杂请求可经过**证据整理 -> 预算检查 -> 审批准备 -> 执行 -> 产物交付**，无需人类手动交接
- runtime output 文件、执行事件和任务历史保留在 workspace 里，不埋在某人的终端
- 高影响动作直接进入人类审批，配合快速的 TabTabTab 风格审批循环

#### 适用场景

- 高风险运营决策需要多 Agent 协调（如：活动方案需要协调员拆任务、内容策划产出、执行运营跟进、风险审核兜底）
- 跨天任务需要队列、交接、产物、重试和人类检查点
- 希望工作沉淀为长期资产，而非聊天记录

#### 演示示例

**频道内的多 Agent 协作与人类审批循环**：

1. 人类在频道里提出请求：`48 小时内完成活动方案、物料清单、风险清单和对外宣传初稿。先拆任务，再分配负责人。`
2. **总控协调员 Agent** 自动拆解任务，分配给内容策划、执行运营、风险审核等专业 Agent
3. 各 Agent 收集上下文（文档、知识页、Google Workspace 文件、历史执行产物）
4. 高风险动作（如：写入共享 Sheet、外发宣传文案、预算敏感操作）**在发生前被标记**，进入人类审批节点
5. 人类**一次决策，完整可见**：批准或拒绝，无需微观管理
6. Agent 完成工作，结果写回任务、文档、附件和 runtime output

> **协作的三层会话模型**（执行上下文如何跨 runtime 传递）：
> - `agent_router_session` -- 平台事实源，跨 runtime 共享
> - `agent_router_provider_session` -- provider 缓存，runtime 绑定，fallback 时弃用
> - `agent_router_context_snapshot`（type=handoff）-- 跨 runtime 的「行李」，按 router_session_id 读取
>
> `continuationMode` 三态：`same_provider_resume`（同 provider 续跑）/ `cold_rebuild`（冷重建）/ `fallback`（带行李的冷启动）

这就是「协作」支柱的视频内容（`multi-agent-war-room.mp4`）。

---

### 5.4 安全：权限控制面与审计

#### 功能说明

随着 Agent 承担更多执行工作，治理不能事后补上。AgentSpace 把所有治理集中到一个控制面，每个动作都有边界、记录和 owner。

权限模型围绕**资源、actor、grant source、执行能力、外部 delegation** 组织：

| 控制面 | 能力 |
| --- | --- |
| Workspace 成员 | owner/admin/member 角色、邀请链接、join codes、邀请历史 |
| 频道访问 | 加入、频道邀请、访问请求、读写断言 |
| 直接会话隐私 | 直接会话仅限参与者和相关 agent owner |
| Agent 管理 | owner、instructions、频道可用性、技能、知识、runtime binding |
| Runtime 授权 | user-level grants、runtime sharing、bind/unbind、runtime provider health |
| Daemon 安全 | API token 创建/撤销、远程 daemon 注册、runtime display name |
| 文档 | owner/editor/viewer 角色、agent access、permission requests、version rollback |
| Google Workspace | OAuth credential owner、agent-scoped delegation、external document requests |
| 审批 | runtime tool approvals、knowledge proposal approvals、document permissions |
| 诊断 | missing grants、revoked credentials、orphaned grants、unavailable providers |

#### 适用场景

- 需要按资源树或 actor 反查权限
- 需要在一个控制面内撤销、审计和诊断权限漂移
- 敏感动作（凭据、文档、runtime access、工具调用、外发动作）必须集中检查

#### 演示示例

**权限诊断与撤销**：

```bash
# 查看权限树
npm run cli -- permissions tree --json

# 查看 actor 权限摘要
npm run cli -- permissions actor-summary --actor <user-id> --json

# 权限诊断（missing grants / revoked credentials / orphaned grants / unavailable providers）
npm run cli -- permissions diagnostics --json
```

审计层（`recordWorkspaceAuditEventSync`）记录每个 Agent 的动作、决策和输出：

- 谁发起了动作（actor：user / agent / external_guest）
- 动作作用于什么资源（resource reference，脱敏）
- 决策结果（allow / require_approval / deny）
- 完整审批与执行链路

> **安全演示要点**：在频道里让一个 Agent 尝试写入未授权文档--系统会**拦截并要求审批**，审计里完整可见。关闭 agent/channel policy 后，bot 不回复。这就是「安全」支柱的视频内容（`permission-governance.mp4`）。

---

## 6. 集成能力

### 6.1 飞书（Feishu/Lark）原生体验

飞书是 AgentSpace 的**主集成通道**（在知识图谱中是连接度最高的 god 节点）。设计原则是「**每个 AgentSpace agent 绑定一个自己的飞书 bot**」，而非统一一个命令行式 bot。

#### 6.1.1 核心映射模型

```text
Feishu Bot App   <-> AgentSpace Agent
Feishu Chat      <-> AgentSpace Channel
Feishu User      <-> AgentSpace User 或 External Guest
Feishu Thread    <-> AgentSpace Thread / Task context
Feishu Resource  <-> AgentSpace channel document / data table
```

唯一性规则：

```text
(provider, tenantKey, feishuAppId)        唯一定位一个 agent bot binding
(provider, tenantKey, feishuChatId)       唯一定位一个 channel binding
(provider, tenantKey, feishuUserId/openId/unionId)  唯一定位一个 user binding 或 guest reference
(provider, tenantKey, feishuChatId, feishuThreadId) 唯一定位一个 thread binding
```

#### 6.1.2 管理员最小配置

每个 agent 只需绑定一个飞书 bot，最小表单仅需 **App ID + App Secret**：

```text
AgentSpace Agent: Codex
Feishu Bot: Codex Bot
必填: App ID, App Secret
```

高级配置收进折叠区：Verification Token、Encrypt Key、Tenant Key、Transport（WebSocket worker / EventCallback）、Docs/Sheets/Base scopes、自动建群策略、未绑定用户策略。

#### 6.1.3 普通用户使用方式

普通用户在飞书群里**直接 @具体 agent bot**，无需 `/agent` 命令：

```text
@Codex Bot 帮我看一下这个 PR 为什么测试失败
@HermesAgent Bot 总结一下这个飞书文档
@OpenClaw Bot 查一下这张表
```

后台处理：`Feishu chat_id -> AgentSpace channel`；`app_id/bot identity -> AgentSpace agent`；`open_id/union_id -> AgentSpace user 或 external_guest`；`channel + agent membership + resource policy -> allow / require_approval / deny`。

#### 6.1.4 自动建群体验（默认推荐）

```text
用户创建飞书群
用户把 Codex Bot 拉进群
AgentSpace 收到机器人进群事件（im.chat.member.bot.added_v1）
AgentSpace 自动创建 channel
AgentSpace 自动绑定 feishuChatId -> channel
AgentSpace 自动把 Codex agent 加入该 channel
Codex Bot 在飞书群发确认卡片
```

若 HermesAgent Bot 也被拉进同一群：发现 feishuChatId 已有 channel binding，**不创建新 channel**，只把 HermesAgent 加入同一个 AgentSpace channel。

#### 6.1.5 接入方式

- **WebSocket worker（默认）**：不要求公网 HTTPS callback，入门门槛低，适合「每个 agent 一个 bot」的多 bot 场景。仅需 App ID + App Secret。
- **EventCallback（高级）**：用于公网 SaaS webhook、严格回调验签/加密事件、企业安全审计。需 App ID + App Secret + Verification Token（建议加 Encrypt Key）。

必须订阅的事件：`im.message.receive_v1`（消息入站）、`card.action.trigger`（审批/交互卡片）、`im.chat.member.bot.added_v1`（机器人进群，用于自动建群）。

#### 6.1.6 External Guest（未绑定用户）

未绑定飞书用户**不创建真实登录 user**，映射为 `external_guest` actor，默认低权限：

```text
unboundUserMode = reply_on_mention        # 被 @ 才回复
guestPermissionProfile = channel_context_only  # 仅当前频道上下文
写入 / 审批 / 私有资源 / 高风险工具 -> 全部 require_identity
```

Guest 可做：当前频道普通问答、接收 agent 回复。
Guest 不可做：访问私有 workspace 资源、调用高风险工具、写 Docs/Sheets/Base、创建审批决定、管理 channel/agent/resource binding。

Guest 请求高权限动作时返回身份绑定卡片：`请先绑定 AgentSpace 身份后继续。[绑定身份]`。

#### 6.1.7 飞书 CLI 命令

```bash
# 绑定 agent bot
agent-space integrations feishu bind-agent-bot \
  --workspace-id <id> --agent <agent-id-or-name> \
  --env-file scripts/feishu/.env \
  --app-id-env FEISHU_APP_ID --app-secret-env FEISHU_APP_SECRET --json

# 检查 readiness
agent-space integrations feishu agent-bot-readiness --workspace-id <id> --agent <agent> --strict --json

# 配置自动建群 / 未绑定用户策略
agent-space integrations feishu auto-provision-policy \
  --workspace-id <id> \
  --unbound-user-mode reply_on_mention \
  --guest-permission-profile channel_context_only --json

# 查看 channel 绑定
agent-space integrations feishu channel-bindings --workspace-id <id> --json
```

#### 6.1.8 Smoke 测试

```bash
# Dry-run（无网络）
npm run smoke:feishu -- --dry-run

# 严格 live smoke
npm run smoke:feishu -- --strict-live --env-file scripts/feishu/.env

# 生成 smoke-env 模板
npm run smoke:feishu -- --smoke-env --json

# 数据操作 smoke（Docs/Sheets/Base）
npm run smoke:feishu -- --data-operations

# Feishu Postgres DB 集成测试（自动创建临时 Neon 分支，串行运行后删除）
npm run test:feishu:db
```

> **边界（务必遵守）**：飞书 bot 身份**不自动授权 data plane**。Docs/Sheets/Base 仍需 resource binding + policy + 审批。不让飞书群成员列表成为权限事实源，不让 bot 绕过 AgentSpace 审批，不让未绑定用户默认获得 member 权限。

---

### 6.2 Slack 消息传输

Slack 是飞书之外的第二消息传输通道，提供与飞书对等的 Agent 体验。

#### 核心能力

- **Slack MessageTransportAdapter** -- 与飞书对齐的消息传输适配器
- **Slack 请求签名** -- `X-Slack-Signature` + timestamp 验签
- **Slack OAuth v2** -- Add to Slack 托管流程
- **Slack Socket Mode Worker** -- `apps.connections.open`，无需公网 webhook
- **Slack Outbox Drain + 429 Retry-After** -- 出站消息排空与限流重试
- **Slack 原生 Agent 体验** -- `agent_view`、`app_context_changed` 事件

#### 推荐 App Scopes

MVP 与 Phase 2 阶段所需的 Slack app scopes 见 `TODO/121-slack-message-transport-and-agent-experience.md`。

#### 架构意义

Slack 接入推动了一个**Provider-Neutral Common Layer 重构（Phase 12）**：把飞书与 Slack 共用的消息传输、Agent 体验、治理逻辑抽象到 provider-neutral common 层，避免两套并行的集成代码。

---

### 6.3 Google Workspace

AgentSpace 提供面向 Agent 的 **scoped Google Workspace delegation**：

- Google Sheets 和 Docs 的创建或链接
- agent-scoped OAuth 委托（一个 Agent 只能访问被显式委托的范围）
- 缺少访问权限时的 permission request flows
- credential owner 模型：谁拥有 OAuth credential，谁就能管理 delegation

---

## 7. 治理功能

### 7.1 审批流

#### 功能说明

高风险动作直接进入人类审批，配合快速审批循环让 Agent 继续推进的同时人类保持控制。审批类型包括：

- **runtime tool approvals** -- Agent 调用敏感工具前审批
- **knowledge proposal approvals** -- 知识提案审批
- **document permissions** -- 文档权限请求审批
- **data operation approvals** -- Docs/Sheets/Base 写入审批（带 SHA-256 payloadHash）

#### 飞书审批卡片

飞书数据操作审批流（`executeFeishuDataOperationWithApproval`）：

1. `planBoundFeishuWriteDataOperationWithApproval` -- 规划带审批的写操作
2. `createFeishuDataOperationApprovalRequestSync` -- 创建审批请求
3. `queueFeishuDataOperationApprovalCardBestEffort` -- 推送审批卡片到飞书
4. 人类在飞书卡片上点击批准/拒绝（`card.action.trigger`）
5. `processFeishuCardActionCallback` -- 处理卡片回调
6. `reviewFeishuDataOperationApproval` -- 审批落定，执行写入
7. `queueFeishuDataOperationReviewStatusCardBestEffort` -- 推送结果状态卡片

#### 演示示例

在频道里让 Agent 写入共享 Sheet -> 系统推送审批卡片到飞书 -> 人类批准 -> Agent 写入并回写 -> 审计完整可见（approvalId + payloadHash + resource binding）。

---

### 7.2 数据面治理（Docs / Sheets / Base）

#### 功能说明

飞书 Docs / Sheets / Base 是受治理的数据面资源，绑定后才能被 Agent 读写。

```text
Feishu Doc       -> AgentSpace channel_document
Feishu Sheet     -> AgentSpace data_table
Feishu Base table -> AgentSpace data_table
```

**读取规则**：需 resource binding + channel/agent policy 允许；external guest 只能读 explicitly guest-readable 的当前 channel 资源。

**写入规则**：一律走 AgentSpace approval；external guest 不能发起最终写入（可生成请求草案，要求绑定身份后继续）；保留 payload hash、operation run、audit、evidence。

#### 数据操作规划

`planFeishuDataOperation` / `buildFeishuDataOperationPolicyInput` 负责把一次数据操作规划为带策略输入的执行计划，校验 resource binding 上下文（`validateFeishuAgentSpaceResourceAccessForDataOperation`）。

#### Channel Document 协作

频道文档支持块级协作（`rebuildChannelDocumentBlocksForVersion`、`createChannelDocumentChangeSet`、`createChannelDocumentConflict`），含版本、变更集、冲突检测和 presence。

---

### 7.3 运行时绑定与 Fallback

#### 7.3.1 employee_runtime_binding

数字员工与 runtime 的绑定**不是通过提示词，而是 DB 表** `employee_runtime_binding`（`employee_name -> runtime_id`）。

生命周期：**BIND -> STORE -> GUARD -> CONSUME -> UNBIND/DELETE**（事务清理）

- `bindEmployeeRuntimeSync` -- 绑定（含权限守卫 + ledger + 频道消息）
- `unbindEmployeeRuntimeSync` -- 解绑
- `readEmployeeRuntimeBindingSync` -- 读取绑定并判断 runtime 可用性
- `enqueueNativeTaskSync` -- 任务入队；**无绑定则任务无法入队**，绑定 runtime_id 盖到任务上由 runtime 认领

#### 7.3.2 员工定义如何传入 runtime

分两层：

1. **绑定关系**：DB 表 `employee_runtime_binding`，不由提示词传递
2. **员工定义（身份 + instructions 系统提示词）**：执行时由 `prepareDaemonTaskContext` 通过 `buildTaskPromptWithDocumentContexts` / `buildAgentContextLines` 拼入 prompt 字符串，再由 `runProviderTask` / `runAgentRouterProviderTask` 发送给所绑定的 runtime 的 provider

> prompt 开头明确：身份、语气、职责只基于用户配置，**不补充通用系统身份**。

#### 7.3.3 Runtime 离线时的 Fallback 重指派

Fallback 是 **pull-based**：online runtime B 在 `claimNextQueuedTaskForRuntimeSync` 轮询时，先找自己的任务，无果则偷别人的。

**偷任务的 4 道闸门**：

1. B 自身 online
2. 同 workspace
3. 原runtime 必须 offline
4. 请求者可用 B（`canUserUseRuntimeSync`）；同 provider 优先，否则跨 provider 兜底（`existsUsableOnlineRuntimeForProvider`）

命中后 `UPDATE agent_task_queue SET runtime_id=B` 重指派（事务保护），`routingMode=cold_rebuild_fallback`。

**离线触发**：`markDaemonOfflineSync` / 重注册 diff / 心跳超时；`heartbeatDaemonSync` 翻回 online；`pruneOfflineDaemonsSync` 7 天清理。

**失败侧**：`isBlockedFailure` 判阻塞、`isProviderSessionInvalidFailure` 标记 session 失效、`buildFailureHandoffSnapshot` 存上下文让 fallback runtime 续跑。

> **关键**：fallback 只改 `task.runtime_id`，**不改 `employee_runtime_binding`** -- 绑定定义层不动，A 恢复后新任务仍走 A。

#### 7.3.4 Handoff Snapshot 如何重建上下文

Fallback 是「**带行李的冷启动**」：保留平台级进度（handoff / memory / 事件流通过 router_session_id 传递），丢弃 provider 级 session（B 新开 provider session 冷重建）。

组装侧：`buildRouterSessionPromptContext` -> `readAgentRouterSessionForTaskSync` -> `chooseProviderSessionForTaskSync`（跨 runtime 通常 null）-> `readLatestAgentRouterContextSnapshotSync`（读 A 的 handoff 快照，截 2400 字符）-> memorySummary + transcript 最后 40 条（每 220 字符）-> 兜底指令「不要假设隐藏 session 仍存在，按平台状态继续」。

---

### 7.4 技能与知识库

AgentSpace 包含可复用执行构件：

- **file-backed workspace skills** -- 可创建、导入、导出并分配给 Agent（`createSkill` + `assignSkillToCurrentAgent` + `applySkillImportOperations`）
- **knowledge pages / materials / attachments / channel docs / generated knowledge proposals**
- Google Sheets 和 Docs 创建或链接
- 面向 Agent 的 scoped Google Workspace delegation
- 缺少访问权限时的 permission request flows

Runtime output manifests（`readAgentOutputManifest` / `writeAgentOutputManifest`）记录每次执行的输出、附件、channel docs、skill imports、knowledge proposals，作为可追踪历史。

---

## 8. CLI 与 Daemon 运维

### 8.1 CLI 总览

```bash
npm run cli -- help                      # 帮助
npm run cli -- doctor --json             # 环境体检
npm run cli -- workspace status --json   # workspace 状态
npm run cli -- db status --json          # 数据库状态
npm run cli -- im channels --json        # IM 频道
npm run cli -- channel list --json       # 频道列表
npm run cli -- task list --json          # 任务列表
npm run cli -- daemon status --json      # daemon 状态
```

数据库命令：

```bash
npm run db:pg:status -- --json
npm run db:pg:init
npm run db:pg:migrate -- --dry-run --sqlite-path data/agent-space.sqlite --json
```

### 8.2 Runtime Output CLI

`output.ts` 提供的运行时产物命令：`runAttach` / `runText` / `runValidate` / `runPreview`（附加、文本、校验、预览），`runDocumentUpsert` / `runDocumentBlockOperation`（文档操作），`runSkillCommand`（技能命令）。

### 8.3 Runtime 能力诊断

`capabilities.ts` / `cli.ts` 提供能力诊断：诊断 runtime tool capabilities、allowed tools、shell patterns、env（`runCapabilityDiagnostics`）。

### 8.4 Daemon 管理

- 打包：`npm run daemon:pack`
- 启动：`agent-space-daemon start --foreground --server-url ... --daemon-token ...`
- 健康检查：`inspectOpenClawDaemonAuthHealth`、`buildOpenClawProviderHealthSnapshot`
- 远程 daemon 注册与 token 创建/撤销（daemon 安全控制面）

### 8.5 质量检查

```bash
npm run build
npm run typecheck
npm run lint:web
npm run test:web
npm run test:e2e:web
npm run quality:web
```

---

## 9. 完整演示场景：48 小时活动落地战

这是产品推荐的端到端演示主题，完整覆盖四大支柱。准备 4 类原料：活动 brief、场地或客户约束、预算说明、历史复盘/聊天摘要/会议纪要。

### Step 1：导入业务原料

把文件、摘要或手工输入导入工作区。

- **演示重点**：原料不是直接塞进一条长对话；系统能记录来源、状态和后续引用关系

### Step 2：生成候选员工

根据原料生成至少 3 个候选员工：总控协调员、内容策划、执行运营、风险审核。

- **演示重点**：员工有来源、有职责、有适配场景；候选员工和已上岗员工是两种状态

### Step 3：招募上岗并加入频道

把需要的员工招募到实际协作体系，进入不同频道或默认挂到总控室。

- **演示重点**：这是「组织补位」，不是单纯把一个 bot 拉进群；上岗后成员状态同步到协作侧

### Step 4：创建跨天任务

在频道中发起真实任务：

> 48 小时内完成活动方案、物料清单、风险清单和对外宣传初稿。先拆任务，再分配负责人。

- **演示重点**：任务绑定频道与执行者；频道内能同时看到消息、任务和当前成员

### Step 5：制造阻塞与升级

任务执行中途插入变化：预算砍掉 30%、场地限制新增、客户要求增加传播动作、某个角色缺少上下文或权限。

- **演示重点**：任务不是继续在聊天里漂浮；系统能看到阻塞、升级、交接与下一手负责人（此处演示 Fallback 重指派与 handoff snapshot）

### Step 6：沉淀正式输出

要求系统最终产出：活动执行方案、任务分工表、风险清单、宣传文案初稿、待确认事项列表。

- **演示重点**：输出不只是一串聊天记录；结果能沉淀成文档、附件、任务状态和后续交接基线

### 成功标准

一次成功的 showcase 应让观众看到：

- 原料如何转成数字员工
- 员工如何进入真实工作流
- 任务如何跨步骤推进而不是停留在单轮问答
- 中间阻塞如何触发升级或交接
- 最终结果如何沉淀为长期资产

### 不要这样演示

- 让多个 Agent 在频道里自由聊天
- 主要展示角色设定和聊天风格
- 只展示即时回复，不展示任务状态变化
- 只展示群聊记录，不展示文档、附件和交接沉淀

---

## 10. 附录：命令速查与排障

### 10.1 命令速查

| 任务 | 命令 |
| --- | --- |
| 启动 Web | `npm run setup && npm run dev:web` |
| CLI 体检 | `npm run cli -- doctor --json` |
| 初始化 DB | `npm run db:pg:init` |
| 打包 daemon | `npm run daemon:pack` |
| AgentRouter smoke | `agent-router run --harness <name> --cwd <dir> "<prompt>"` |
| 绑定飞书 bot | `agent-space integrations feishu bind-agent-bot ...` |
| 飞书 dry-run smoke | `npm run smoke:feishu -- --dry-run` |
| 飞书 live smoke | `npm run smoke:feishu -- --strict-live --env-file ...` |
| 飞书 DB 测试 | `npm run test:feishu:db` |
| 质量检查 | `npm run quality:web` |

### 10.2 排障

- **daemon 离线**：检查 `heartbeatDaemonSync`、`markDaemonOfflineSync`；7 天未恢复会被 `pruneOfflineDaemonsSync` 清理
- **任务无法入队**：检查 `employee_runtime_binding` 是否存在；无绑定则 `enqueueNativeTaskSync` 拒绝入队
- **runtime session 失效**：`isProviderSessionInvalidFailure` 会标记，触发 `buildFailureHandoffSnapshot`，由 fallback runtime 冷重建
- **飞书 bot 不回复**：检查 agent bot binding 是否 active、channel binding 是否 active、agent 是否 enabled in channel、actor 是否被 channel policy 允许、runtime 是否 available
- **PowerShell 5.1 滚动失效**（graphify 相关）：使用 Windows Terminal，或 `pip uninstall graspologic` 回退到 NetworkX Louvain

### 10.3 进阶文档

- 远程 daemon 部署测试：`deploy/REMOTE_DAEMON_TEST.md`
- 创始团队执行 showcase：`deploy/FOUNDER_EXECUTION_SHOWCASE.md`
- Daemon package README：`packages/daemon/README.md`
- Web 环境变量模板：`deploy/systemd/agentspace.env.example`
- Daemon 环境变量模板：`deploy/systemd/agentspace-daemon.env.example`

---

## 路线图速览

**已实现**：多租户工作空间、Google 登录、成员体系与访问控制；PostgreSQL 主存储、附件、可靠通知；频道文档、知识库、全局搜索、审批、任务看板、预算、成本与性能仪表盘；远程 daemon、runtime sharing、AgentRouter harness switching、OpenClaw provider health、Hermes Agent support；agent-scoped Google Workspace OAuth、Google Sheets 创建/回写、runtime output CLI、permission center。

**计划中**：更强的 AgentRouter 平台会话；更深入的 OpenClaw provider 加固；多 Agent 隔离与 sandbox policy layer；更完整的 integration adapter contract；runtime tool marketplace 与更多 agent-native app harnesses；更严格的 attachment signed URL 与 storage isolation 策略。

---

*本手册由 AgentSpace 知识图谱与产品文档编制。图谱涵盖 5,344 个节点（5,288 code / 37 document / 19 image）、9,509 条边、441 个社区。如需查询特定功能细节，可运行 `/graphify query "<问题>"` 或 `/graphify explain "<概念>"`。*
