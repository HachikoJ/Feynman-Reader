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

  useEffect(() => {
    void initializeStore()
      .then(() => setLang(getSettings().language))
      .catch(() => undefined)
  }, [])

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

      <nav aria-label={lang === 'zh' ? '条款目录' : 'Table of contents'} className="mac-surface mb-5 rounded-2xl p-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
          {lang === 'zh' ? '快速跳转' : 'Jump to section'}
        </p>
        <ol className="flex flex-wrap gap-2 text-xs">
          {currentContent.sections.map((section, index) => (
            <li key={section.title}>
              <a
                href={`#privacy-section-${index + 1}`}
                className="inline-flex min-h-9 items-center rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1.5 text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                {section.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <article className={`mac-surface ${styles.policyArticle} ${styles.activatedPanel}`}>
        {currentContent.sections.map((section, index) => (
          <section key={section.title} id={`privacy-section-${index + 1}`} className={`${styles.policySection} scroll-mt-20`}>
            <h2>{section.title}</h2>
            <MarkdownRenderer content={section.content} />
          </section>
        ))}
      </article>
    </main>
  )
}
