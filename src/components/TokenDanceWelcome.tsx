'use client'

import { useRef } from 'react'
import { ArrowRight, BookOpen, CreditCard, ExternalLink, KeyRound, UserRound, X } from 'lucide-react'
import { Language } from '@/lib/i18n'
import { isWatchaOAuthEnabled } from '@/lib/accountClient'
import TokenDanceLogo from './TokenDanceLogo'
import WatchaLogo from './WatchaLogo'
import styles from './PreferenceSurfaces.module.css'
import { keepTaskDialogFocus, useTaskDialogFocus } from './useTaskDialogFocus'

interface Props {
  lang: Language
  onContinue: () => void
}

export const TOKENDANCE_WELCOME_KEY = 'feynman-tokendance-welcome'
export const TOKENDANCE_WELCOME_VERSION = '2'

const pricingUrl = 'https://tokendance.space/models/deepseek-v4-flash-0731'

export default function TokenDanceWelcome({ lang, onContinue }: Props) {
  const sheetRef = useRef<HTMLElement>(null)
  const continueRef = useRef<HTMLButtonElement>(null)
  useTaskDialogFocus(sheetRef, continueRef)

  const content = lang === 'zh'
    ? {
        eyebrow: '开始自己的阅读与练习',
        title: isWatchaOAuthEnabled() ? '先使用【观猹】登录，再配置 AI' : '先登录账号，再配置 AI',
        description: `请先${isWatchaOAuthEnabled() ? '使用【观猹】' : ''}登录，即可导入书籍与阅读笔记。生成分析、评估或使用费曼小助手时，请自行配置 TokenDance API Key，并确认数据传输。`,
        features: [
          { icon: UserRound, title: isWatchaOAuthEnabled() ? '【观猹】登录' : '账号登录', text: '进入个人书架，在账号中心回顾金句、学习统计和活动记录' },
          { icon: BookOpen, title: '阅读与练习', text: '导入电子书或已有划线，阅读原文、整理笔记，再用自己的话讲解' },
          { icon: KeyRound, title: 'TokenDance AI', text: '自行配置 API Key 并确认数据传输后，即可生成分析、评估和助手回复' },
          { icon: CreditCard, title: '余额与计费', text: 'AI 调用费用由你的 TokenDance 账户承担，实际扣费以账户账单为准' }
        ],
        pricing: '查看 TokenDance 实时价目',
        continue: '了解并进入书架'
      }
    : {
        eyebrow: 'Start your own reading and practice',
        title: 'Sign in before configuring AI',
        description: `Sign in${isWatchaOAuthEnabled() ? ' with Watcha' : ''} to import books and reading notes. To generate analyses, receive evaluations, or use Feynman Assistant, configure your own TokenDance API key and confirm data transfer.`,
        features: [
          { icon: UserRound, title: isWatchaOAuthEnabled() ? 'Watcha sign-in' : 'Account sign-in', text: 'Open your bookshelf and review quotes, learning statistics, and activity in Account Center' },
          { icon: BookOpen, title: 'Reading and practice', text: 'Import ebooks or existing highlights, read sources, organize notes, and explain in your own words' },
          { icon: KeyRound, title: 'TokenDance AI', text: 'Configure your own API key and confirm data transfer to generate analyses, evaluations, and assistant replies' },
          { icon: CreditCard, title: 'Balance and billing', text: 'AI usage is charged to your own TokenDance account according to your account bill' }
        ],
        pricing: 'View TokenDance live pricing',
        continue: 'Continue to bookshelf'
      }

  const handleContinue = () => {
    localStorage.setItem(TOKENDANCE_WELCOME_KEY, TOKENDANCE_WELCOME_VERSION)
    onContinue()
  }

  return (
    <div className={styles.sheetScrim} onClick={handleContinue}>
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tokendance-welcome-title"
        aria-describedby="tokendance-welcome-description"
        tabIndex={-1}
        className={`mac-dialog ${styles.sheetCard} flex flex-col`}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            handleContinue()
            return
          }
          keepTaskDialogFocus(event)
        }}
      >
        <div className={`mac-glass ${styles.sheetHeader} px-5 py-4 sm:px-8`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TokenDanceLogo className="h-8 w-auto max-w-[180px] object-contain object-left sm:h-10" />
            <div className="flex items-center gap-2">
              <span className="rounded-full border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)]">
                {content.eyebrow}
              </span>
              <button
                type="button"
                onClick={handleContinue}
                className="icon-button h-9 w-9"
                aria-label={lang === 'zh' ? '关闭欢迎提示' : 'Close welcome notice'}
                data-tip={lang === 'zh' ? '关闭' : 'Close'}
              >
                <X size={17} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-8 sm:py-7">
          <h1 id="tokendance-welcome-title" className="text-2xl font-bold sm:text-3xl">{content.title}</h1>
          <p id="tokendance-welcome-description" className="mt-3 max-w-2xl text-sm leading-6 text-[var(--text-secondary)] sm:text-base">
            {content.description}
          </p>

          <div className="mt-6 grid gap-x-6 gap-y-4 border-y border-[var(--border)] py-5 sm:grid-cols-2">
            {content.features.map(feature => {
              const FeatureIcon = feature.icon
              return (
                <div key={feature.title} className="flex min-w-0 items-start gap-3">
                  <div className="tokendance-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg">
                    {FeatureIcon === UserRound && isWatchaOAuthEnabled() ? <WatchaLogo size={32} /> : <FeatureIcon size={18} aria-hidden="true" />}
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold">{feature.title}</h2>
                    <p className="mt-1 text-xs leading-5 text-[var(--text-secondary)]">{feature.text}</p>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="brand-offer mt-5 rounded-lg p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="brand-offer-badge">{lang === 'zh' ? '限时优惠' : 'Limited-time savings'}</span>
              <strong className="brand-emphasis-coral text-lg sm:text-xl">
                {lang === 'zh' ? 'DeepSeek V4 Flash 峰时最高约省 20%' : 'Up to about 20% off DeepSeek V4 Flash at peak hours'}
              </strong>
            </div>
            <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">
              {lang === 'zh'
                ? '当前适用于峰时火山方舟端口；实际价格、适用线路、时段及活动期限以 TokenDance 官方实时价目和通知为准。'
                : 'Currently applies to the Volcengine Ark route at peak hours. Actual prices, eligible routes, periods, and offer dates follow TokenDance official live pricing and notices.'}
            </p>
          </div>

        </div>

        <div className={`mac-glass ${styles.sheetFooter} px-5 py-3 sm:px-8`}>
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
            <a
              href={pricingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="tokendance-link inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium hover:underline"
            >
              {content.pricing}
              <ExternalLink size={16} aria-hidden="true" />
            </a>
            <button type="button" onClick={handleContinue} ref={continueRef} className="btn-primary min-h-11 justify-center sm:min-w-52">
              {content.continue}
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
