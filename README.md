# LogLens — 审计记录 RESTful API

基于 FastAPI + SQLAlchemy + SQLite 的最小实现，提供审计记录的追加与只读查询（不可变）。

## 运行

```bash
pip install -r requirements.txt
# 必须显式配置 token→scope 映射（无内置默认凭证，缺失时应用拒绝启动）
export AUDIT_TOKENS='{"your-secret-token": ["audit:write", "audit:read"]}'
uvicorn app.main:app --reload
```

OpenAPI 文档：`http://127.0.0.1:8000/docs`

## 配置（环境变量）

| 变量 | 说明 | 默认 |
| --- | --- | --- |
| `AUDIT_DB_URL` | SQLAlchemy 数据库地址 | `sqlite:///./audit_records.db` |
| `AUDIT_TOKENS` | **必填**。JSON：`{"token": ["scope", ...]}`，scope 为 `audit:write` / `audit:read`。未设置或非法时应用启动即失败；系统不内置任何默认凭证。 | 无（必须显式配置） |

> 安全说明：凭证由部署方通过 `AUDIT_TOKENS` 注入，不硬编码、不入库、不进日志。请使用足够随机的
> token；具备 `audit:write` 的 token 仅下发给受信任的写入方。

## 时间字段约定

`occurredAt` 与查询参数 `startTime` / `endTime` 必须是带时区的 ISO 8601（如 `2026-12-08T01:39:00Z`
或 `2026-12-08T09:39:00+08:00`），不带时区的字符串会被拒绝（`400`）。写入时统一归一化为 UTC 存储，
响应中时间字段以 UTC `Z` 结尾格式回显：因此响应值与请求字面值在带非 UTC 偏移或含亚秒时会不同，
但表示同一时刻（例如 `10:00:00+08:00` 回显为 `02:00:00Z`）。

## 端点

| 方法 | 路径 | 权限 |
| --- | --- | --- |
| POST | `/api/v1/audit-records` | `audit:write` |
| GET | `/api/v1/audit-records` | `audit:read` |
| GET | `/api/v1/audit-records/{id}` | `audit:read` |

不提供 PUT / PATCH / DELETE，访问返回 `405` 且 `Allow: GET, POST`。所有非 2xx 响应统一为
`{"error": {"code", "message", "details", "traceId"}}`。

## 测试

```bash
pytest -q
```
