#!/usr/bin/env bash
set -Eeuo pipefail

# Verify the public path after SafeLine is introduced. This deliberately checks
# user-visible behavior and does not send exploit payloads to production.
BASE_URL="${1:-https://reader.deline.top}"
BASE_URL="${BASE_URL%/}"
WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

HEADERS="$WORK_DIR/headers"
BODY="$WORK_DIR/body"
SW_HEADERS="$WORK_DIR/sw-headers"

curl_common=(
  --silent
  --show-error
  --connect-timeout 10
  --max-time 30
  --retry 2
  --retry-delay 1
)

fail() {
  echo "SafeLine 发布验证失败：$1" >&2
  exit 1
}

fetch_root() {
  curl "${curl_common[@]}" -D "$HEADERS" -o "$BODY" "$BASE_URL/?waf_smoke_check=1&book=%E4%B9%8C%E5%90%88%E4%B9%8B%E4%BC%97" \
    || fail "首页无法访问"
  grep -q '费曼读书助手' "$BODY" || fail "首页内容不是费曼读书助手，可能返回了 WAF 挑战页或错误页"
}

status_code() {
  curl "${curl_common[@]}" -o /dev/null -w '%{http_code}' "$1"
}

fetch_root

grep -Eiq '^content-security-policy:' "$HEADERS" || fail "缺少 Content-Security-Policy"
grep -Eiq '^x-frame-options:.*deny' "$HEADERS" || fail "缺少 X-Frame-Options"
grep -Eiq '^x-content-type-options:.*nosniff' "$HEADERS" || fail "缺少 X-Content-Type-Options"
grep -Eiq '^referrer-policy:' "$HEADERS" || fail "缺少 Referrer-Policy"
grep -Eiq '^permissions-policy:' "$HEADERS" || fail "缺少 Permissions-Policy"
grep -Eiq '^cross-origin-opener-policy:.*same-origin' "$HEADERS" || fail "缺少 Cross-Origin-Opener-Policy"
grep -Eiq '^strict-transport-security:' "$HEADERS" || fail "缺少 Strict-Transport-Security"

ROOT_STATUS="$(status_code "$BASE_URL/")"
[[ "$ROOT_STATUS" == "200" ]] || fail "首页返回 HTTP $ROOT_STATUS"

for retired_path in "/reader" "/reader/?view=settings&tokendance_callback=1" "/feynmanreader" "/feynmanreader/settings"; do
  RETIRED_STATUS="$(status_code "$BASE_URL$retired_path")"
  [[ "$RETIRED_STATUS" == "410" ]] || fail "停用入口 $retired_path 返回 HTTP $RETIRED_STATUS，而不是 410"
done

CSS_PATH="$(grep -oE 'href="/_next/static/css/[^"]+\.css"' "$BODY" | sed -n '1p' | cut -d'"' -f2)"
JS_PATH="$(grep -oE 'src="/_next/static/[^" ]+\.js"' "$BODY" | sed -n '1p' | cut -d'"' -f2)"
[[ -n "$CSS_PATH" ]] || fail "首页没有找到 CSS 静态资源"
[[ -n "$JS_PATH" ]] || fail "首页没有找到 JavaScript 静态资源"

[[ "$(status_code "$BASE_URL$CSS_PATH")" == "200" ]] || fail "CSS 静态资源无法访问"
[[ "$(status_code "$BASE_URL$JS_PATH")" == "200" ]] || fail "JavaScript 静态资源无法访问"
SW_STATUS="$(curl "${curl_common[@]}" -D "$SW_HEADERS" -o /dev/null -w '%{http_code}' "$BASE_URL/sw.js")"
[[ "$SW_STATUS" == "200" ]] || fail "Service Worker 无法访问"
grep -Eiq '^cache-control:.*no-store' "$SW_HEADERS" || fail "Service Worker 缺少 no-store 缓存策略"
[[ "$(grep -Eic '^cache-control:' "$SW_HEADERS")" == "1" ]] || fail "Service Worker 返回了重复的 Cache-Control"

# Next.js pages may render an empty POST. Check the read-only health route's
# explicit method contract instead of treating page rendering as a write.
POST_STATUS="$(curl "${curl_common[@]}" -X POST -o /dev/null -w '%{http_code}' "$BASE_URL/api/health/")"
[[ "$POST_STATUS" == "405" ]] || fail "只读健康接口没有拒绝 POST 请求（HTTP $POST_STATUS）"

for blocked_path in "/.env" "/.git/config" "/next.config.js" "/_next/static/unknown.map"; do
  BLOCKED_STATUS="$(status_code "$BASE_URL$blocked_path")"
  case "$BLOCKED_STATUS" in
    2*) fail "敏感路径 $blocked_path 返回了 HTTP $BLOCKED_STATUS" ;;
  esac
done

echo "SafeLine 发布验证通过：$BASE_URL"
echo "已验证首页、用户查询参数、CSP、安全响应头、Next.js 静态资源、Service Worker、非 GET 请求和敏感路径拦截。"
