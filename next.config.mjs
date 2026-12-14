import { realpathSync } from 'node:fs'
import path from 'node:path'

// pnpmのリンク配下を直接含めるとVercelが梱包を拒否するため、実体を指定する。
const pdfJsRoot = path.relative(process.cwd(), realpathSync('node_modules/pdfjs-dist')).split(path.sep).join('/')

/** @type {import('next').NextConfig} */
const nextConfig = {
  // 空き容量が少ない検証端末では、ビルドごとのディスクキャッシュを作らない。
  ...(process.env.KAKEIZU_NO_BUILD_CACHE === '1' ? {
    webpack(config) {
      config.cache = false
      return config
    },
  } : {}),
  images: {
    unoptimized: true,
  },
  // 読み取り前の画像処理に使うネイティブモジュール。バンドルせず実行時に読み込む
  serverExternalPackages: ['sharp', 'pdfjs-dist', '@napi-rs/canvas'],
  outputFileTracingIncludes: {
    '/api/review-koseki-field': [`${pdfJsRoot}/package.json`, `${pdfJsRoot}/{cmaps,standard_fonts,wasm,legacy/build}/**/*`],
    '/api/analyze-koseki': [`${pdfJsRoot}/package.json`, `${pdfJsRoot}/{cmaps,standard_fonts,wasm,legacy/build}/**/*`],
  },
  // 戸籍という機微情報を扱うため、防御的なセキュリティヘッダーを全レスポンスに付与する
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          // クリックジャッキング防止（iframe埋め込み禁止）
          { key: 'X-Frame-Options', value: 'DENY' },
          // MIMEスニッフィング防止
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // 外部サイトへ遷移する際にURL（案件IDなど）を漏らさない
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // 使用しないブラウザ機能を明示的に無効化
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          // HTTPS強制（1年、サブドメイン含む）
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        ],
      },
    ]
  },
}

export default nextConfig
