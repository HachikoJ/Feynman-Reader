'use client'

import { Language } from '@/lib/i18n'
import AppIcon from './AppIcon'

interface BaseProps {
  className?: string
  style?: React.CSSProperties
}

// 基础骨架屏
export function Skeleton({ className = '', style }: BaseProps) {
  return (
    <div
      className={`bg-[var(--bg-secondary)] rounded animate-pulse motion-reduce:animate-none ${className}`}
      style={style}
    />
  )
}

// 书籍卡片骨架屏
interface BookCardSkeletonProps {
  lang?: Language
}

export function BookCardSkeleton({ lang: _lang }: BookCardSkeletonProps) {
  return (
    <div className="bookshelf-grid-item space-y-2">
      <div className="aspect-[3/4] rounded-md bg-[var(--bg-secondary)] animate-pulse motion-reduce:animate-none border border-[var(--border)]" />
      <div className="space-y-1.5 pt-1">
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </div>
  )
}

// 书架骨架屏（网格视图）
export function BookshelfGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="bookshelf-room">
      {Array.from({ length: count }).map((_, i) => (
        <BookCardSkeleton key={i} />
      ))}
    </div>
  )
}

// 书架骨架屏（列表视图）
export function BookshelfListSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card flex gap-4 p-3">
          <Skeleton className="w-16 h-22 rounded-lg flex-shrink-0" />
          <div className="flex-1 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-2 flex-1">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-3.5 w-32" />
              </div>
              <Skeleton className="h-6 w-14 rounded-full" />
            </div>
            <Skeleton className="h-3.5 w-full" />
            <div className="flex gap-2">
              <Skeleton className="h-5 w-14 rounded-full" />
              <Skeleton className="h-5 w-14 rounded-full" />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

// 统计与英雄区骨架屏（与 macOS 书架 1fr + 右栏布局对齐，避免 CLS）
export function StatsSkeleton() {
  return (
    <div className="mac-shelf-overview">
      <div className="rounded-[23px] border border-[var(--border)] bg-[var(--bg-secondary)] p-6 sm:p-8 min-h-[204px] sm:min-h-[264px] flex items-center justify-between gap-6">
        <div className="flex-1 space-y-3">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-10 w-3/4 max-w-sm" />
          <Skeleton className="h-4 w-1/2 max-w-xs" />
          <Skeleton className="h-11 w-32 rounded-full mt-4" />
        </div>
        <Skeleton className="hidden sm:block w-[136px] aspect-[3/4] rounded-md flex-shrink-0" />
      </div>
      <div className="mac-shelf-summary">
        <div className="card mac-shelf-statistics space-y-2.5">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-full" />
        </div>
        <div className="card p-3 space-y-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-9 w-full rounded-full" />
        </div>
      </div>
    </div>
  )
}

// 设置页面骨架屏
export function SettingsSkeleton() {
  return (
    <div className="max-w-[880px] mx-auto space-y-6">
      <Skeleton className="h-9 w-40" />

      <div className="card space-y-4">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-11 w-full rounded-xl" />
        <Skeleton className="h-4 w-3/4" />
      </div>

      <div className="card space-y-3">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-11 w-full rounded-xl" />
        <Skeleton className="h-11 w-full rounded-xl" />
      </div>
    </div>
  )
}

// 阅读页面骨架屏
export function ReadingViewSkeleton() {
  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-10 w-44 rounded-full" />
        <div className="flex gap-2">
          <Skeleton className="h-10 w-24 rounded-full" />
          <Skeleton className="h-10 w-24 rounded-full" />
        </div>
      </div>

      <div className="card p-6 space-y-4">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  )
}

// 加载状态组件（带骨架屏）
interface LoadingStateProps {
  type: 'bookshelf' | 'settings' | 'reading' | 'stats' | 'card-grid' | 'card-list'
  count?: number
  lang?: Language
}

export function LoadingState({ type, count, lang = 'zh' }: LoadingStateProps) {
  switch (type) {
    case 'bookshelf':
      return (
        <div aria-busy="true" role="status" aria-label={lang === 'zh' ? '正在加载书架' : 'Loading bookshelf'}>
          <StatsSkeleton />
          <BookshelfGridSkeleton count={count} />
        </div>
      )
    case 'settings':
      return <SettingsSkeleton />
    case 'reading':
      return <ReadingViewSkeleton />
    case 'stats':
      return <StatsSkeleton />
    case 'card-grid':
      return <BookshelfGridSkeleton count={count} />
    case 'card-list':
      return <BookshelfListSkeleton count={count} />
    default:
      return (
        <div className="card text-center py-12" role="status" aria-busy="true">
          <AppIcon name="refresh" tone="accent" size={32} className="mx-auto mb-3 animate-spin motion-reduce:animate-none" />
          <p className="text-sm text-[var(--text-secondary)]">{lang === 'zh' ? '加载中...' : 'Loading...'}</p>
        </div>
      )
  }
}

// 文本骨架屏
export function TextSkeleton({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  return (
    <div className={`space-y-2 ${className}`}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          className="h-4"
          style={{ width: `${Math.max(60, 100 - i * 10)}%` }}
        />
      ))}
    </div>
  )
}

// 圆形头像骨架屏
export function AvatarSkeleton({ size = 40 }: { size?: number }) {
  return (
    <Skeleton
      className="rounded-full"
      style={{ width: size, height: size }}
    />
  )
}

// 图片骨架屏
export function ImageSkeleton({ aspectRatio = 'aspect-[3/4]', className = '' }: { aspectRatio?: string; className?: string }) {
  return (
    <div className={`bg-[var(--bg-secondary)] rounded-lg animate-pulse motion-reduce:animate-none ${aspectRatio} ${className}`} />
  )
}

// 表格行骨架屏
export function TableRowSkeleton({ cells = 5 }: { cells?: number }) {
  return (
    <div className="flex gap-4 p-3 border-b border-[var(--border)]">
      {Array.from({ length: cells }).map((_, i) => (
        <Skeleton key={i} className="h-4 flex-1" />
      ))}
    </div>
  )
}

// 表格骨架屏
export function TableSkeleton({ rows = 5, cells = 5 }: { rows?: number; cells?: number }) {
  return (
    <div className="card p-0 overflow-hidden">
      <div className="flex gap-4 p-3 bg-[var(--bg-secondary)] font-medium border-b border-[var(--border)]">
        {Array.from({ length: cells }).map((_, i) => (
          <Skeleton key={i} className="h-4 flex-1" />
        ))}
      </div>
      <div>
        {Array.from({ length: rows }).map((_, i) => (
          <TableRowSkeleton key={i} cells={cells} />
        ))}
      </div>
    </div>
  )
}
