#!/bin/bash

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
COZE_WORKSPACE_PATH="${COZE_WORKSPACE_PATH:-${ROOT_DIR}}"
export COZE_WORKSPACE_PATH

cd "${COZE_WORKSPACE_PATH}"

# 远程构建需要后端 HTTPS origin。平台注入进程 env 的 COZE_PROJECT_DOMAIN_DEFAULT 优先；
# 构建容器若未注入，则从平台项目环境变量读取（与 server/src/platform-env.ts 同一来源）。
if [ -z "${PROJECT_DOMAIN:-}" ] && [ -z "${COZE_PROJECT_DOMAIN_DEFAULT:-}" ]; then
    if command -v python3 >/dev/null 2>&1; then
        DOMAIN="$(python3 - <<'PY' 2>/dev/null || true
try:
    from coze_workload_identity import Client
    client = Client()
    for env_var in client.get_project_env_vars():
        if env_var.key == "COZE_PROJECT_DOMAIN_DEFAULT":
            print(env_var.value)
            break
    client.close()
except Exception:
    pass
PY
)"
        if [ -n "${DOMAIN}" ]; then
            export COZE_PROJECT_DOMAIN_DEFAULT="${DOMAIN}"
        fi
    fi
fi

if [ -n "${PROJECT_DOMAIN:-}" ] || [ -n "${COZE_PROJECT_DOMAIN_DEFAULT:-}" ]; then
    echo "✅ 后端域名已就绪: ${PROJECT_DOMAIN:-${COZE_PROJECT_DOMAIN_DEFAULT}}"
else
    echo "⚠️  警告: 未取到后端域名（PROJECT_DOMAIN / COZE_PROJECT_DOMAIN_DEFAULT）。远程小程序构建将失败。" >&2
fi

echo "✅ 初始化完成"
