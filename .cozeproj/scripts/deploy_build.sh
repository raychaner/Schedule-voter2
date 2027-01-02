#!/bin/bash
set -Eeuo pipefail

export TARO_APP_DATA_MODE="${TARO_APP_DATA_MODE:-remote}"
if [[ "$TARO_APP_DATA_MODE" != "remote" ]]; then
    echo "Deployment requires TARO_APP_DATA_MODE=remote." >&2
    exit 1
fi

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
if [[ "${COZE_TARO_LOCAL_ACTIVE:-}" != "${ROOT_DIR}" ]]; then
    exec node "$ROOT_DIR/.cozeproj/scripts/local-workspace.cjs" build "$@"
fi
COZE_WORKSPACE_PATH="${COZE_WORKSPACE_PATH:-${ROOT_DIR}}"
export COZE_WORKSPACE_PATH

cd "${COZE_WORKSPACE_PATH}"
if [ -f "./.cozeproj/scripts/init_env.sh" ]; then
    echo "⚙️ Initializing environment..."
    bash ./.cozeproj/scripts/init_env.sh
else
    echo "⚠️ Warning: init_env.sh not found, skipping environment init."
fi
echo "Installing dependencies..."
# 安装所有依赖（包含 Taro 核心和 React）
if [[ "${COZE_TARO_LOCAL_MIRROR:-}" != "1" ]]; then
    bash "$ROOT_DIR/.cozeproj/scripts/prepare-node-modules.sh" --prefer-frozen-lockfile --prefer-offline
fi

# 平台另有 build_wechatmini 任务。镜像只运行 NestJS，不依赖小程序打包时的后端域名。
echo "Validating sources and building the API server..."
pnpm validate
pnpm build:server
if [[ ! -s server/dist/main.js ]]; then
    echo "Missing server/dist/main.js required by deploy_run.sh." >&2
    exit 1
fi
echo "Backend image build completed: server/dist/main.js"
