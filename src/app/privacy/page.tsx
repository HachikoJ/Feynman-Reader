'use client'

import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import MarkdownRenderer from '@/components/MarkdownRenderer'
import styles from '@/components/PreferenceSurfaces.module.css'
import { Language } from '@/lib/i18n'
import { initializeStore, getSettings } from '@/lib/store'
import { privacyPolicyContent } from '@/lib/privacyPolicy'

export default function PrivacyPolicy() {
  const [lang, setLang] = useState<Language>('zh')
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    void initializeStore()
      .then(() => setLang(getSettings().language))
      .finally(() => setMounted(true))
  }, [])

  if (!mounted) return null

  const currentContent = privacyPolicyContent[lang]

  const handleBack = () => {
    const referrer = document.referrer
    if (referrer) {
      try {
        if (new URL(referrer).origin === window.location.origin && window.history.length > 1) {
          window.history.back()
          return
        }
      } catch {
        // Invalid referrers fall back to the app home page.
      }
    }

    window.location.assign('/')
  }

  return (
    <main className={`${styles.route} ${styles.privacyPage}`} lang={lang === 'zh' ? 'zh-CN' : 'en'}>
      <div className={styles.privacyToolbar}>
        <button type="button" onClick={handleBack} className={`mac-glass ${styles.backControl}`}>
          <ArrowLeft size={16} aria-hidden="true" />
          {lang === 'zh' ? '返回' : 'Back'}
        </button>
      </div>

      <header className={styles.privacyHeader}>
        <h1 className={styles.pageTitle}>{currentContent.title}</h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">{currentContent.lastUpdated}</p>
      </header>

      <article className={`mac-surface ${styles.policyArticle} ${styles.activatedPanel}`}>
        {currentContent.sections.map((section) => (
          <section key={section.title} className={styles.policySection}>
            <h2>{section.title}</h2>
            <MarkdownRenderer content={section.content} />
          </section>
        ))}
      </article>
    </main>
  )
}
