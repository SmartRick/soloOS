# MCP：把麦田能力暴露给其他 Agent

麦田现在同时提供 **HTTP MCP** 和 **stdio MCP**，工具目录与内置创作 Agent 共用同一套实现（`packages/agent/src/tools.ts`），因此两边的参数、权限和副作用一致。

## 1. 启动

### HTTP（推荐）

```bash
pnpm dev:server
# 端点：http://127.0.0.1:8790/mcp
```

默认只允许本机访问。给其他机器或远程 Agent 用时，设置口令：

```dotenv
MAITIAN_MCP_TOKEN=换成一个长随机串
```

之后请求必须带：

```http
Authorization: Bearer <MAITIAN_MCP_TOKEN>
```

没有设置 `MAITIAN_MCP_TOKEN` 时，非本机请求会返回 `401`。

### stdio

开发态：

```bash
pnpm mcp
# 等价于 pnpm --filter @maitian/server mcp
```

构建后：

```bash
pnpm build
pnpm --filter @maitian/server mcp:built
```

stdio 进程会读取与 API 相同的 `.env`、`config` 和数据目录。

## 2. 工具目录

所有工具都要求或接受 `personaId`，不会跨画像写入。

| 分组 | 工具 | 说明 |
|---|---|---|
| 画像 | `persona_list` `persona_context` `account_list` | 画像、自有账号、上下文 |
| 对标 | `benchmark_list` `benchmark_add` `benchmark_sync` | 添加/同步对标账号（可能计费） |
| 内容 | `posts_list` `content_get` `content_import` `content_analysis` `content_transcribe` | 本地内容、链接解析、导入作品/对标、转写与拆解 |
| 推荐 | `recommendations_list` `discover_run` | 读取推荐、重新采集（计费） |
| 内容库 | `library_list` `library_get` `library_create` `library_propose` `library_update` `library_save` | 稿件、阶段、正文、版本、待确认建议 |
| 文件夹 | `folder_list` `folder_create` `folder_delete` | 内容库分组 |
| 任务 | `job_list` `job_get` `job_cancel` `job_retry` `job_discover` `job_import` | 后台采集/同步/导入任务 |
| 记忆 | `insights_search` `insight_write` | 长期洞察 |
| 存档/成本 | `archive_calls` `archive_media` `spend_today` | DataXAPI 原始响应、媒体、花费 |
| 完整 Agent | `agent_ask` | 把问题交给带工具循环的麦田 Agent，可能产生模型费用 |

### 写操作

`content_import`、`benchmark_add`、`benchmark_sync`、`discover_run`、`library_create`、`library_propose`、`library_update`、`library_save`、`folder_create`、`folder_delete`、`insight_write`、`job_discover`、`job_import` 都会写数据。`content_import`、`benchmark_add`、`benchmark_sync`、`discover_run`、`job_discover`、`job_import` 还会调用 DataXAPI 产生费用。

`library_propose` 默认只生成待确认建议，不直接改稿件；建议带 `expectedRevision` 基线，用户在内容库查看 diff 后应用。`library_update` 用于用户明确要求跳过确认的直接写入，同样支持 `expectedRevision`；正文上限可以用 `maxChars` 强制校验。重复 `content_import` 或 `library_save` 不会覆盖已有稿件。

## 3. 客户端配置示例

### Claude Code / 支持 HTTP MCP 的客户端

`.mcp.json`：

```json
{
  "mcpServers": {
    "maitian": {
      "type": "http",
      "url": "http://127.0.0.1:8790/mcp",
      "headers": {
        "Authorization": "Bearer 你的-MAITIAN_MCP_TOKEN"
      }
    }
  }
}
```

本机且未设置 token 时可省略 headers。

### stdio 客户端

```json
{
  "mcpServers": {
    "maitian": {
      "command": "node",
      "args": ["apps/server/dist/mcp-stdio.js"],
      "env": {
        "DATAXAPI_API_KEY": "…",
        "DEEPSEEK_API_KEY": "…"
      }
    }
  }
}
```

开发态可把 `command` 换成 `pnpm`，`args` 换成 `["mcp"]`，工作目录指向仓库根目录。

## 4. 推荐调用顺序

1. `persona_list` → 找到 `personaId`；
2. `persona_context` → 读定位、受众、目标体量、关键词；
3. `benchmark_list` / `recommendations_list` / `library_list` → 取当前状态；
4. 需要新资料时再 `content_import`、`benchmark_sync` 或 `discover_run`；
5. 写稿件先 `library_get`；默认用 `library_propose` 提交建议（带 `expectedRevision`），只有明确要求直接写入时才用 `library_update`。

## 5. 验证

测试覆盖 `apps/server/test/mcp.test.ts`：通过 `InMemoryTransport` 连接 MCP Server，检查工具目录、`persona_list` 调用和未知工具错误。HTTP 层可手工验证：

```bash
curl -s http://127.0.0.1:8790/api/health
```

`/api/health` 的 `mcp` 字段会返回端点和是否需要 token。

## 6. 权限与边界

- MCP 不暴露发布动作；发布仍走原有 `hub` 链路和人工确认。
- 不返回 API key、Cookie 或非公开数据。
- `agent_ask` 是完整模型调用，其他 Agent 批量调用时要自行控制频率和费用。
- 远程暴露时请同时限制网络入口（反向代理鉴权、VPN 或内网），不要只依赖可选 token。
