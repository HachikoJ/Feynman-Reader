'use client'

import { useState } from 'react'
import Image from 'next/image'
import WatchaLogo from './WatchaLogo'
import styles from './WatchaProductBadge.module.css'

export default function WatchaProductBadge({ lang }: { lang: 'zh' | 'en' }) {
  const [imageFailed, setImageFailed] = useState(false)
  const alt = lang === 'zh' ? '费曼读书助手 观猹徽章' : 'Feynman Reader on Watcha'

  return (
    <a
      href="https://watcha.cn/products/fei-man-du-shu-zhu-shou?utm_source=product-badge&utm_content=invite"
      target="_blank"
      rel="noopener noreferrer"
      aria-label={alt}
      className={`${styles.badge} mx-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-4 focus-visible:ring-offset-[var(--bg-primary)]`}
    >
      {imageFailed ? (
        <span className={styles.fallback}>
          <WatchaLogo size={22} variant="rounded" />
          <span>{lang === 'zh' ? '在观猹查看 · 费曼读书助手' : 'Featured on Watcha · Feynman Reader'}</span>
        </span>
      ) : (
        <>
          <Image
            src="https://tos.watcha.cn/public/images/invite-1-white.png"
            alt={alt}
            width={250}
            height={54}
            unoptimized
            className={styles.light}
            onError={() => setImageFailed(true)}
          />
          <Image
            src="https://tos.watcha.cn/public/images/invite-1-black.png"
            alt={alt}
            width={250}
            height={54}
            unoptimized
            className={styles.dark}
            onError={() => setImageFailed(true)}
          />
        </>
      )}
    </a>
  )
}
