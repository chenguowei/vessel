#!/usr/bin/env bash
# Claude Code Hook wrapper.
# 从 stdin 读 hook payload,POST 到平台,根据响应决定是放行还是 deny。
#
# 用法(在 .claude/settings.json hooks.command 中):
#   /path/to/hook-wrapper.sh <event-name>
#
# 环境变量(由 settings.json env 字段注入):
#   NV_API_URL          平台基址,如 http://127.0.0.1:3000
#   NV_SESSION_ID       session id
#   NV_SESSION_TOKEN    session JWT
#
# Claude Code Hook 协议:
#   - 默认放行: exit 0,stdout 空
#   - 阻止工具调用: exit 0 + stdout JSON
#       {"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}
#     或 exit 2 + stderr 写原因
set -euo pipefail

EVENT="${1:?missing event name}"
URL="${NV_API_URL:?missing NV_API_URL}/internal/hooks/${EVENT}"

RESP="$(
  curl -sS \
    -H "Authorization: Bearer ${NV_SESSION_TOKEN:-}" \
    -H "X-Session: ${NV_SESSION_ID:-}" \
    -H "Content-Type: application/json" \
    --data-binary @- \
    "$URL" || true
)"

# 平台返回包含 "decision":"block" → 转译为 Claude Code deny 格式
if printf '%s' "$RESP" | grep -q '"decision":"block"'; then
  REASON="$(printf '%s' "$RESP" | sed -nE 's/.*"reason":"([^"]*)".*/\1/p')"
  printf '{"hookSpecificOutput":{"hookEventName":"%s","permissionDecision":"deny","permissionDecisionReason":"%s"}}\n' \
    "$EVENT" "$REASON"
  exit 0
fi

# 默认放行
exit 0
