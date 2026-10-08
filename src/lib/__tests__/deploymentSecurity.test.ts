/** @jest-environment node */

import { readFileSync } from 'fs'
import { join } from 'path'
import { spawnSync } from 'child_process'

describe('production security header deployment', () => {
  const securityConfig = readFileSync(join(process.cwd(), '00-feynman-security-headers.conf'), 'utf8')
  const deployScript = readFileSync(join(process.cwd(), 'deploy.sh'), 'utf8')
  const packageJson = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
  const secretScanWorkflow = readFileSync(join(process.cwd(), '.github/workflows/secret-scan.yml'), 'utf8')
  const safelineDoc = readFileSync(join(process.cwd(), 'docs/operations/safeline-rollout.md'), 'utf8')
  const safelineVerifier = readFileSync(join(process.cwd(), 'scripts/verify-safeline-rollout.sh'), 'utf8')
  const productNginx = readFileSync(join(process.cwd(), 'reader.deline.top.conf'), 'utf8')
  const proxySource = readFileSync(join(process.cwd(), 'src/proxy.ts'), 'utf8')
  const tokendanceSource = readFileSync(join(process.cwd(), 'src/lib/tokendance.ts'), 'utf8')
  const nginxHeaders = [
    'X-Frame-Options',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'Cross-Origin-Opener-Policy',
    'Strict-Transport-Security'
  ]

  it('defines every required header at the Nginx http level', () => {
    for (const header of nginxHeaders) {
      expect(securityConfig).toContain(`add_header ${header}`)
    }
    expect(securityConfig).toContain('"1:https" "max-age=31536000; includeSubDomains"')
  })

  it('installs the shared config and verifies the live HTTPS response', () => {
    expect(deployScript).toContain('00-feynman-security-headers.conf')
    expect(deployScript).toContain('https://reader.deline.top/')
    expect(deployScript).toContain('/etc/nginx/conf.d/reader.deline.top.conf')
    expect(securityConfig).toContain('reader.deline.top 1;')
    expect(securityConfig).not.toContain('www.deline.top 1;')
    for (const header of ['Content-Security-Policy', ...nginxHeaders]) {
      expect(deployScript).toContain(`"${header}"`)
    }
    expect(deployScript).toContain('停用入口')
    expect(safelineVerifier).toContain('停用入口')
  })

  it('waits for reload headers but still fails when a required security header stays missing', () => {
    const check = deployScript.slice(deployScript.indexOf('REQUIRED_HEADERS=('), deployScript.indexOf('\ncurl -fsS --retry 3 --connect-timeout'))
    const run = (headers: string) => spawnSync('bash', ['-c', `
      set -Eeuo pipefail
      RELEASE_ID=test
      curl() { printf '%s\\n' "$MOCK_HEADERS"; }
      sleep() { :; }
      ${check}
    `], { env: { ...process.env, MOCK_HEADERS: headers }, encoding: 'utf8' })
    const headers = ['Content-Security-Policy', ...nginxHeaders].map(header => `${header}: test`).join('\n')
    expect(run(headers).status).toBe(0)
    const failed = run(headers.replace('X-Frame-Options: test', ''))
    expect(failed.status).toBe(1)
    expect(failed.stdout).toContain('9/10')
    expect(failed.stderr).toContain('公网 HTTPS 响应缺少 X-Frame-Options')
  })

  it('leaves CSP to the nonce-aware Next proxy instead of emitting a second static policy', () => {
    expect(securityConfig).not.toContain('map $feynman_csp')
    expect(securityConfig).not.toContain('add_header Content-Security-Policy')
    expect(proxySource).toContain("response.headers.set('Content-Security-Policy', policy)")
    expect(proxySource).toContain("script-src ${scriptSources.join(' ')}")
  })

  it('publishes a standalone Node service without deleting chunks used by open pages', () => {
    expect(deployScript).toContain('RELEASES_DIR=')
    expect(deployScript).toContain('mv -Tf "$NEXT_LINK" "$WEB_ROOT"')
    expect(deployScript).toContain('rsync -a "$WEB_ROOT/.next/static/"')
    expect(deployScript).toContain('OLD_CHUNK_URL')
    expect(deployScript).toContain('rollback_on_error')
    expect(deployScript).toContain('pm2 start')
    expect(deployScript).toContain('/api/health/')
    expect(packageJson.scripts.start).toBe('next start -p 8080 -H 127.0.0.1')
    expect(productNginx).toContain('proxy_pass http://127.0.0.1:8080;')
    expect(deployScript).not.toContain('rsync -a --delete')
  })

  it('upgrades every HTTP request except the ACME challenge to HTTPS', () => {
    const httpServer = productNginx.slice(productNginx.indexOf('server {'), productNginx.indexOf('server {', productNginx.indexOf('server {') + 1))
    expect(httpServer).toContain('location ^~ /.well-known/acme-challenge/')
    expect(httpServer).toContain('location / { return 308 https://reader.deline.top$request_uri; }')
    expect(httpServer).not.toContain('proxy_pass http://127.0.0.1:8080;')
  })

  it('uses a query-free access log format for OAuth callbacks', () => {
    expect(productNginx).toContain('log_format feynman_no_query')
    expect(productNginx).toContain('"$request_method $uri $server_protocol"')
    expect(productNginx).toContain('rt=$request_time request_id=$request_id')
    expect(productNginx).not.toContain('access_log /var/log/nginx/reader.deline.top.access.log combined')
    expect(productNginx).not.toContain('log_format feynman_no_query \'$request')
  })

  it('does not cache HTML or missing static chunks as immutable assets', () => {
    expect(productNginx).toContain('map $upstream_status $feynman_static_cache_control')
    expect(productNginx).toContain('default "no-store, no-cache, must-revalidate, max-age=0"')
    expect(productNginx).toContain('proxy_hide_header Cache-Control')
    expect(productNginx).toContain('add_header Cache-Control $feynman_static_cache_control always')
    expect(productNginx).toContain('add_header Cache-Control "private, no-store, max-age=0" always')
    expect(productNginx).toContain('expires off')
  })

  it('keeps security headers in every location that overrides add_header inheritance', () => {
    const locations = [...productNginx.matchAll(/location [^{]+\{((?:[^{}]|\{[^{}]*\})*)\}/g)]
      .map(match => match[1]).filter(body => body.includes('add_header Cache-Control'))
    expect(locations).toHaveLength(5)
    for (const body of locations) {
      for (const header of nginxHeaders) {
        const directive = securityConfig.split('\n').find(line => line.startsWith(`add_header ${header} `))!
        expect(body).toContain(directive)
      }
    }
  })

  it('serializes deployments and rejects dirty source by default', () => {
    expect(deployScript).toContain('flock -n 9')
    expect(deployScript).toContain('FEYNMAN_READER_ALLOW_DIRTY_SOURCE=true')
    expect(deployScript).toContain('NGINX_CONFIG_NEW="${NGINX_CONFIG}.new.$$"')
    expect(deployScript).toContain('NGINX_SECURITY_CONFIG_NEW="${NGINX_SECURITY_CONFIG}.new.$$"')
  })

  it('retires old product aliases before they can reach configuration screens', () => {
    expect(productNginx).toContain('location = /reader { return 410; }')
    expect(productNginx).toContain('location ^~ /reader/ { return 410; }')
    expect(productNginx).toContain('location = /feynmanreader { return 410; }')
    expect(productNginx).toContain('location ^~ /feynmanreader/ { return 410; }')
    expect(tokendanceSource).toContain("TOKENDANCE_APP_URL = 'https://www.deline.top'")
    expect(tokendanceSource).toContain('TOKENDANCE_REQUEST_APP_URL = TOKENDANCE_APP_URL')
    expect(readFileSync(join(process.cwd(), 'src/app/api/ai/chat/completions/route.ts'), 'utf8')).toContain('TOKENDANCE_REQUEST_APP_URL')
    expect(tokendanceSource).toContain("TOKENDANCE_CALLBACK_ORIGIN = 'https://reader.deline.top'")
    expect(tokendanceSource).toContain('TOKENDANCE_CALLBACK_ORIGIN}${APP_ROUTES.home}')
    expect(tokendanceSource).not.toContain('window.location.origin}${APP_ROUTES.home}')
  })

  it('removes Finder metadata after every server build', () => {
    expect(packageJson.scripts.postbuild).toBe('node scripts/sanitize-static-export.mjs')
    const sanitizer = readFileSync(join(process.cwd(), 'scripts/sanitize-static-export.mjs'), 'utf8')
    expect(sanitizer).toContain("entry.name === '.DS_Store'")
    expect(secretScanWorkflow).toContain("git ls-files | grep -E '(^|/)\\.DS_Store$'")
  })

  it('disables Next.js powered-by disclosure', () => {
    const nextConfig = readFileSync(join(process.cwd(), 'next.config.js'), 'utf8')
    expect(nextConfig).toContain('poweredByHeader: false')
  })

  it('rejects retired browser-side activation logic in the published source', () => {
    expect(secretScanWorkflow).toContain('git grep -nE "$forbidden" -- src')
    expect(secretScanWorkflow).not.toContain('git rev-list --all')
  })

  it('documents and verifies a low-false-positive SafeLine rollout', () => {
    expect(safelineDoc).toContain('不启用人机验证、身份认证、HTML/JavaScript 动态防护')
    expect(safelineDoc).toContain('api.deepseek.com')
    expect(safelineDoc).toContain('观察至少一个完整高峰周期')
    expect(safelineVerifier).toContain('费曼读书助手')
    for (const header of nginxHeaders) {
      expect(safelineVerifier).toContain(header)
    }
    expect(safelineVerifier).toContain('POST')
    expect(safelineVerifier).toContain('/.env')
  })
})
