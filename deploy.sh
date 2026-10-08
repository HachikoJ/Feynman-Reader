#!/bin/bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="${FEYNMAN_READER_PROJECT_DIR:-$SCRIPT_DIR}"
WEB_ROOT="${FEYNMAN_READER_WEB_ROOT:-/var/www/feynman-reader}"
DEPLOY_ROOT="${FEYNMAN_READER_DEPLOY_ROOT:-/var/www/feynman-reader-deploy}"
RELEASES_DIR="$DEPLOY_ROOT/releases"
NGINX_CONFIG="/etc/nginx/conf.d/reader.deline.top.conf"
NGINX_SECURITY_CONFIG="/etc/nginx/conf.d/00-feynman-security-headers.conf"
RELEASES_TO_KEEP=5
CHUNK_RETENTION_DAYS=14
ENV_FILE="${FEYNMAN_READER_ENV_FILE:-/etc/feynman-reader.env}"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

install -d -m 755 "$DEPLOY_ROOT"
DEPLOY_LOCK_FILE="${FEYNMAN_READER_DEPLOY_LOCK_FILE:-$DEPLOY_ROOT/.deploy.lock}"
exec 9>"$DEPLOY_LOCK_FILE"
if ! flock -n 9; then
  echo "部署失败：已有另一个部署正在运行。" >&2
  exit 1
fi

cd "$PROJECT_DIR"

APP_VERSION="$(node -p 'require("./package.json").version')"
SOURCE_REV="$(git rev-parse HEAD 2>/dev/null || true)"
SOURCE_DIRTY=false
if [[ -n "$SOURCE_REV" && -n "$(git status --porcelain 2>/dev/null)" ]]; then
  SOURCE_DIRTY=true
fi
if [[ "${FEYNMAN_READER_ALLOW_DIRTY_SOURCE:-false}" != "true" && "$SOURCE_DIRTY" == "true" ]]; then
  echo "部署失败：源码工作区不干净。请从已提交的 release commit 部署，或显式设置 FEYNMAN_READER_ALLOW_DIRTY_SOURCE=true。" >&2
  exit 1
fi
SOURCE_REV="${SOURCE_REV:-${FEYNMAN_READER_SOURCE_REV:-}}"
if [[ ! "$APP_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || [[ -n "$SOURCE_REV" && ! "$SOURCE_REV" =~ ^[a-f0-9]{40}$ ]]; then
  echo "部署失败：版本号或源码提交号格式无效。" >&2
  exit 1
fi
RELEASE_ID="$(date -u +%Y%m%d%H%M%S)-v${APP_VERSION}-${SOURCE_REV:0:12}"
[[ -n "$SOURCE_REV" ]] || RELEASE_ID="${RELEASE_ID}manual"
RELEASE_DIR="$RELEASES_DIR/$RELEASE_ID"
NEXT_LINK="/var/www/.feynman-reader-next-${RELEASE_ID}-$$"
CONFIG_BACKUP_DIR="$DEPLOY_ROOT/config-backup-$RELEASE_ID"
NGINX_CONFIG_NEW="${NGINX_CONFIG}.new.$$"
NGINX_SECURITY_CONFIG_NEW="${NGINX_SECURITY_CONFIG}.new.$$"
PREVIOUS_RELEASE=""
OLD_CHUNK_URL=""
SWITCHED=0
CONFIGS_INSTALLED=0

reload_application() {
  if [[ -f "$WEB_ROOT/server.js" ]]; then
    # PM2's daemon can retain an older environment across reloads. Recreate the
    # process so secrets and provider flags loaded from ENV_FILE are applied.
    pm2 delete feynman-reader 2>/dev/null || true
    FEYNMAN_READER_WEB_ROOT="$WEB_ROOT" pm2 start "$PROJECT_DIR/ecosystem.config.cjs" --update-env
    pm2 save --force >/dev/null
  else
    pm2 delete feynman-reader 2>/dev/null || true
    pm2 save --force >/dev/null 2>&1 || true
  fi
}

atomic_switch() {
  local target="$1"
  rm -f "$NEXT_LINK"
  ln -s "$target" "$NEXT_LINK"
  mv -Tf "$NEXT_LINK" "$WEB_ROOT"
}

restore_nginx_configs() {
  if [[ -f "$CONFIG_BACKUP_DIR/reader.deline.top.conf" ]]; then
    install -m 644 "$CONFIG_BACKUP_DIR/reader.deline.top.conf" "$NGINX_CONFIG"
  else
    rm -f "$NGINX_CONFIG"
  fi

  if [[ -f "$CONFIG_BACKUP_DIR/00-feynman-security-headers.conf" ]]; then
    install -m 644 "$CONFIG_BACKUP_DIR/00-feynman-security-headers.conf" "$NGINX_SECURITY_CONFIG"
  else
    rm -f "$NGINX_SECURITY_CONFIG"
  fi
}

rollback_on_error() {
  local status=$?
  trap - EXIT
  rm -f "$NEXT_LINK"

  if [[ $status -ne 0 ]]; then
    echo "部署失败，正在恢复上一版本..." >&2
    if [[ -n "$PREVIOUS_RELEASE" && ( $SWITCHED -eq 1 || ! -e "$WEB_ROOT" ) ]]; then
      atomic_switch "$PREVIOUS_RELEASE" || true
    elif [[ $SWITCHED -eq 1 && -L "$WEB_ROOT" ]]; then
      rm -f "$WEB_ROOT"
    fi

    if [[ $CONFIGS_INSTALLED -eq 1 ]]; then
      restore_nginx_configs || true
    fi
    reload_application || true
    /usr/sbin/nginx -t >/dev/null 2>&1 && systemctl reload nginx || true
  fi

  exit "$status"
}

trap rollback_on_error EXIT

echo "=========================================="
echo "费曼读书助手原子部署：$RELEASE_ID"
echo "=========================================="

echo "1. 安装锁定依赖..."
npm ci

server_watcha_enabled="$(tr '[:upper:]' '[:lower:]' <<< "${FEYNMAN_WATCHA_OAUTH_ENABLED:-false}")"
server_tokendance_enabled="$(tr '[:upper:]' '[:lower:]' <<< "${FEYNMAN_TOKENDANCE_ENABLED:-$server_watcha_enabled}")"
server_deepseek_enabled="$(tr '[:upper:]' '[:lower:]' <<< "${FEYNMAN_DEEPSEEK_OFFICIAL_ENABLED:-$([[ "$server_watcha_enabled" == "true" ]] && echo false || echo true)}")"
server_local_bypass_enabled="$(tr '[:upper:]' '[:lower:]' <<< "${NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS:-false}")"
for provider_flag in server_watcha_enabled server_tokendance_enabled server_deepseek_enabled server_local_bypass_enabled; do
  if [[ "${!provider_flag}" != "true" && "${!provider_flag}" != "false" ]]; then
    echo "部署失败：${provider_flag} 必须是 true 或 false。" >&2
    exit 1
  fi
done
export FEYNMAN_WATCHA_OAUTH_ENABLED="$server_watcha_enabled"
export NEXT_PUBLIC_FEYNMAN_WATCHA_OAUTH_ENABLED="$server_watcha_enabled"
export FEYNMAN_TOKENDANCE_ENABLED="$server_tokendance_enabled"
export NEXT_PUBLIC_FEYNMAN_TOKENDANCE_ENABLED="$server_tokendance_enabled"
export FEYNMAN_DEEPSEEK_OFFICIAL_ENABLED="$server_deepseek_enabled"
export NEXT_PUBLIC_FEYNMAN_DEEPSEEK_OFFICIAL_ENABLED="$server_deepseek_enabled"
export NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS="$server_local_bypass_enabled"

if [[ "$server_watcha_enabled" == "true" && "$server_tokendance_enabled" != "true" ]]; then
  echo "部署失败：观猹登录开启时必须同时开启 TokenDance。" >&2
  exit 1
fi
if [[ "$server_watcha_enabled" == "true" && "$server_deepseek_enabled" == "true" ]]; then
  echo "部署失败：观猹登录恢复后必须关闭 DeepSeek 官方配置渠道。" >&2
  exit 1
fi
if [[ "$server_watcha_enabled" == "false" && "$server_local_bypass_enabled" == "true" ]]; then
  echo "部署失败：审核期间需要用户名密码登录，不能同时启用 NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS。请将其设为 false 或移除后重试。" >&2
  exit 1
fi

if [[ "$server_watcha_enabled" == "true" ]]; then
  for required_watcha_var in TOKENDANCE_OAUTH_CLIENT_ID TOKENDANCE_OAUTH_CLIENT_SECRET FEYNMAN_AUTH_STATE_SECRET; do
    if [[ -z "${!required_watcha_var:-}" ]]; then
      echo "部署失败：观猹登录已开启，但 $required_watcha_var 未配置。" >&2
      exit 1
    fi
  done
fi

echo "2. 应用账号合并数据库迁移..."
npm run migrate:account-merge

echo "2b. 应用管理员安全数据库迁移..."
npm run migrate:admin

echo "2b-1. 应用管理员数据操作存档迁移..."
node scripts/apply-admin-data-migration.mjs

echo "2c. 自动校验管理员唯一身份约束..."
npm run verify:admin

echo "3. 构建并检查 Next.js 服务端产物..."
NODE_ENV=production npm run build
if [[ ! -f "$PROJECT_DIR/.next/standalone/server.js" ]]; then
  echo "部署失败：没有生成 .next/standalone/server.js" >&2
  exit 1
fi
if find "$PROJECT_DIR/.next" "$PROJECT_DIR/public" -name '.DS_Store' -print -quit | grep -q .; then
  echo "部署失败：服务端产物中仍存在 .DS_Store" >&2
  exit 1
fi

echo "4. 创建不可变发布目录并保留旧 Chunk..."
install -d -m 755 "$RELEASES_DIR" "$CONFIG_BACKUP_DIR"
if [[ -e "$RELEASE_DIR" ]]; then
  echo "部署失败：发布目录已存在 $RELEASE_DIR" >&2
  exit 1
fi
install -d -m 755 "$RELEASE_DIR"

if [[ -d "$WEB_ROOT/.next/static" ]]; then
  old_chunk="$(find "$WEB_ROOT/.next/static" -type f -name '*.js' ! -path '*/chunks/app/admin/*' -mtime "-$CHUNK_RETENTION_DAYS" -print -quit)"
  if [[ -n "$old_chunk" ]]; then
    OLD_CHUNK_URL="/_next/static/${old_chunk#"$WEB_ROOT/.next/static/"}"
  fi
  install -d -m 755 "$RELEASE_DIR/.next/static"
  rsync -a "$WEB_ROOT/.next/static/" "$RELEASE_DIR/.next/static/"
fi

rsync -a "$PROJECT_DIR/.next/standalone/" "$RELEASE_DIR/"
install -d -m 755 "$RELEASE_DIR/.next/static" "$RELEASE_DIR/public"
rsync -a "$PROJECT_DIR/.next/static/" "$RELEASE_DIR/.next/static/"
rsync -a "$PROJECT_DIR/public/" "$RELEASE_DIR/public/"
node - "$RELEASE_DIR/release.json" "$APP_VERSION" "$SOURCE_REV" "$RELEASE_ID" "$SOURCE_DIRTY" <<'NODE'
const fs = require('node:fs')
const [file, version, sourceCommit, releaseId, sourceDirty] = process.argv.slice(2)
fs.writeFileSync(file, JSON.stringify({ version, sourceCommit: sourceCommit || null, sourceDirty: sourceDirty === 'true', releaseId, deployedAt: new Date().toISOString() }, null, 2) + '\n', { mode: 0o644 })
NODE
find "$RELEASE_DIR/.next/static" -type f -mtime "+$CHUNK_RETENTION_DAYS" -delete 2>/dev/null || true
if find "$RELEASE_DIR" -name '.DS_Store' -print -quit | grep -q .; then
  echo "部署失败：发布目录中仍存在 .DS_Store" >&2
  exit 1
fi

echo "5. 原子更新并校验 Nginx 配置..."
[[ -f "$NGINX_CONFIG" ]] && cp -a "$NGINX_CONFIG" "$CONFIG_BACKUP_DIR/reader.deline.top.conf"
[[ -f "$NGINX_SECURITY_CONFIG" ]] && cp -a "$NGINX_SECURITY_CONFIG" "$CONFIG_BACKUP_DIR/00-feynman-security-headers.conf"
install -m 644 "$PROJECT_DIR/00-feynman-security-headers.conf" "$NGINX_SECURITY_CONFIG_NEW"
install -m 644 "$PROJECT_DIR/reader.deline.top.conf" "$NGINX_CONFIG_NEW"
mv -f "$NGINX_SECURITY_CONFIG_NEW" "$NGINX_SECURITY_CONFIG"
mv -f "$NGINX_CONFIG_NEW" "$NGINX_CONFIG"
CONFIGS_INSTALLED=1
/usr/sbin/nginx -t

echo "6. 原子切换站点目录并启动 Node 服务..."
if [[ -L "$WEB_ROOT" ]]; then
  PREVIOUS_RELEASE="$(readlink -f "$WEB_ROOT")"
elif [[ -d "$WEB_ROOT" ]]; then
  PREVIOUS_RELEASE="$RELEASES_DIR/legacy-$RELEASE_ID"
  mv "$WEB_ROOT" "$PREVIOUS_RELEASE"
elif [[ -e "$WEB_ROOT" ]]; then
  echo "部署失败：$WEB_ROOT 既不是目录也不是符号链接" >&2
  exit 1
fi

atomic_switch "$RELEASE_DIR"
SWITCHED=1
reload_application
curl -fsS --retry 5 --retry-connrefused --retry-delay 2 --connect-timeout 5 --max-time 10 "http://127.0.0.1:8080/api/health/" | grep -q '"status":"ok"'
systemctl reload nginx

echo "7. 验证公网首页、健康检查、新旧 Chunk 与 HTTPS 安全响应头..."
REQUIRED_HEADERS=(
  "Content-Security-Policy"
  "X-Frame-Options"
  "X-Content-Type-Options"
  "Referrer-Policy"
  "Permissions-Policy"
  "Cross-Origin-Opener-Policy"
  "Strict-Transport-Security"
)

# nginx -s reload returns after signalling the master, before new workers
# necessarily serve traffic. Retry the complete header contract, not only curl.
for header_attempt in {1..10}; do
  RESPONSE_HEADERS="$(curl -fsSI --connect-timeout 10 --max-time 20 "https://reader.deline.top/?release=$RELEASE_ID")" || RESPONSE_HEADERS=""
  missing_header=""
  for header in "${REQUIRED_HEADERS[@]}"; do
    if ! grep -qi "^${header}:" <<< "$RESPONSE_HEADERS"; then
      missing_header="$header"
      break
    fi
  done
  if [[ -z "$missing_header" ]]; then
    break
  fi
  if [[ "$header_attempt" == 10 ]]; then
    echo "部署失败：公网 HTTPS 响应缺少 ${missing_header}" >&2
    exit 1
  fi
  echo "等待 Nginx 配置生效（${header_attempt}/10）：缺少 ${missing_header}"
  sleep 2
done

curl -fsS --retry 3 --connect-timeout 10 --max-time 20 "https://reader.deline.top/api/health/" | grep -q '"status":"ok"'

for retired_path in "/reader" "/reader/?view=settings&tokendance_callback=1" "/feynmanreader" "/feynmanreader/settings"; do
  retired_status="$(curl -sS --retry 3 --connect-timeout 10 --max-time 20 -o /dev/null -w '%{http_code}' "https://reader.deline.top$retired_path")"
  if [[ "$retired_status" != "410" ]]; then
    echo "部署失败：停用入口 $retired_path 返回 HTTP $retired_status，而不是 410" >&2
    exit 1
  fi
done

new_chunk="$(find "$PROJECT_DIR/.next/static" -type f -name '*.js' ! -path '*/chunks/app/admin/*' -print -quit)"
if [[ -z "$new_chunk" ]]; then
  echo "部署失败：构建产物中没有可验证的 JavaScript Chunk" >&2
  exit 1
fi
NEW_CHUNK_URL="/_next/static/${new_chunk#"$PROJECT_DIR/.next/static/"}"
curl -fsS --retry 3 --connect-timeout 10 --max-time 20 "https://reader.deline.top$NEW_CHUNK_URL?release=$RELEASE_ID" >/dev/null
if [[ -n "$OLD_CHUNK_URL" ]]; then
  curl -fsS --retry 3 --connect-timeout 10 --max-time 20 "https://reader.deline.top$OLD_CHUNK_URL?release=$RELEASE_ID" >/dev/null
fi

echo "8. 保留最近 $RELEASES_TO_KEEP 个可回滚版本..."
mapfile -t releases < <(find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -nr | cut -d' ' -f2-)
for old_release in "${releases[@]:$RELEASES_TO_KEEP}"; do
  [[ "$old_release" == "$RELEASE_DIR" ]] || rm -rf -- "$old_release"
done

rm -rf "$CONFIG_BACKUP_DIR"
SWITCHED=0
CONFIGS_INSTALLED=0
trap - EXIT

echo "=========================================="
echo "部署完成：https://reader.deline.top"
echo "=========================================="
