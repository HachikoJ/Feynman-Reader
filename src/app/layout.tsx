import type { Metadata, Viewport } from 'next'
import { headers } from 'next/headers'
import './globals.css'
import './reader-design.css'
import 'katex/dist/katex.min.css'
import InstantTooltip from '@/components/InstantTooltip'
import AppDialogHost from '@/components/AppDialogHost'
import { workspaceAppearanceScript } from '@/lib/workspaceAppearance'

export const metadata: Metadata = {
  metadataBase: new URL('https://reader.deline.top'),
  title: '费曼读书助手 | Feynman Reader',
  description: '基于费曼学习法的 AI 阅读工作台：六阶段阅读、讲解评估、角色问答与费曼小助手，让阅读沉淀为自己的理解。',
  applicationName: '费曼读书助手',
  manifest: '/manifest.json',
  alternates: { canonical: '/' },
  icons: {
    icon: [{ url: '/icon-192.png', type: 'image/png', sizes: '192x192' }],
    apple: [{ url: '/icon-192.png', sizes: '192x192', type: 'image/png' }]
  },
  openGraph: {
    title: '费曼读书助手 | Feynman Reader',
    description: '把一本书讲给 AI 听，直到你真的理解。',
    url: 'https://reader.deline.top',
    siteName: '费曼读书助手',
    type: 'website',
    images: [{ url: '/icon-512.png', width: 512, height: 512, alt: '费曼读书助手' }],
  },
  twitter: {
    card: 'summary',
    title: '费曼读书助手 | Feynman Reader',
    description: '把一本书讲给 AI 听，直到你真的理解。',
    images: ['/icon-512.png'],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: '费曼读书助手'
  },
  formatDetection: {
    telephone: false,
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f6f8fd' },
    { media: '(prefers-color-scheme: dark)', color: '#0f1626' },
  ],
}

const localCacheRecoveryScript = `
(() => {
  if (!['localhost', '127.0.0.1', '::1'].includes(window.location.hostname)) return;
  const marker = 'feynman-local-cache-reset-v4';
  if (window.sessionStorage.getItem(marker) === 'done') return;
  window.sessionStorage.setItem(marker, 'done');
  const tasks = [];
  if ('serviceWorker' in navigator) {
    tasks.push(navigator.serviceWorker.getRegistrations().then(registrations =>
      Promise.all(registrations.map(registration => registration.unregister())).then(() => registrations.length > 0)
    ));
  }
  if ('caches' in window) {
    tasks.push(caches.keys().then(cacheNames => {
      const appCaches = cacheNames.filter(name => name.startsWith('feynman-'));
      return Promise.all(appCaches.map(name => caches.delete(name))).then(() => appCaches.length > 0);
    }));
  }
  Promise.all(tasks).then(results => {
    if (results.some(Boolean)) window.location.reload();
  });
})();`

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const nonce = (await headers()).get('x-nonce') || undefined
  return (
    <html lang="zh" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: workspaceAppearanceScript }} />
        {process.env.NODE_ENV === 'development' && (
          <script nonce={nonce} dangerouslySetInnerHTML={{ __html: localCacheRecoveryScript }} />
        )}
        <meta name="msapplication-TileColor" content="#3459d9" />
        <meta name="msapplication-config" content="/browserconfig.xml" />
      </head>
      <body className="font-sans" suppressHydrationWarning>
        {children}
        <AppDialogHost />
        <InstantTooltip />
      </body>
    </html>
  )
}
