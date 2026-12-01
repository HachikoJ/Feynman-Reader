'use client'

import { useState } from 'react'
import { Language } from '@/lib/i18n'
import {
  PERSONA_TYPES,
  getRecommendedPersonas,
  getSelectedPersonas,
  PersonaType
} from '@/lib/practiceEnhancement'
import AppIcon, { AppIconName, AppIconTone } from './AppIcon'

interface Props {
  lang: Language
  selectedIds?: string[]
  onSelectionChange?: (ids: string[]) => void
  maxSelect?: number
  compact?: boolean
}

const categoryIcons: Record<string, { name: AppIconName; tone: AppIconTone }> = {
  beginner: { name: 'sprout', tone: 'green' },
  peer: { name: 'handshake', tone: 'blue' },
  critical: { name: 'scale', tone: 'amber' },
  expert: { name: 'graduation', tone: 'violet' }
}

const PERSONA_ICON_MAP: Record<string, { name: AppIconName; tone: AppIconTone }> = {
  elementary: { name: 'sprout', tone: 'green' },
  user: { name: 'bookOpen', tone: 'green' },
  college: { name: 'graduation', tone: 'blue' },
  professional: { name: 'briefcase', tone: 'blue' },
  entrepreneur: { name: 'rocket', tone: 'blue' },
  scientist: { name: 'microscope', tone: 'amber' },
  competitor: { name: 'scale', tone: 'amber' },
  nitpicker: { name: 'scan', tone: 'amber' },
  teacher: { name: 'landmark', tone: 'violet' },
  investor: { name: 'building', tone: 'violet' }
}

export function getPersonaIconById(
  personaId: string,
  category?: PersonaType['category']
): { name: AppIconName; tone: AppIconTone } {
  if (PERSONA_ICON_MAP[personaId]) return PERSONA_ICON_MAP[personaId]
  if (category && categoryIcons[category]) return categoryIcons[category]
  const matched = PERSONA_TYPES.find(item => item.id === personaId)
  if (matched && categoryIcons[matched.category]) return categoryIcons[matched.category]
  return { name: 'user', tone: 'blue' }
}

const getPersonaIcon = (persona: PersonaType) => getPersonaIconById(persona.id, persona.category)

export default function PersonaSelector({
  lang,
  selectedIds = [],
  onSelectionChange,
  maxSelect = 3,
  compact = false
}: Props) {
  const [internalSelection, setInternalSelection] = useState<string[]>([])
  const [preference, setPreference] = useState<'beginner' | 'balanced' | 'challenging'>('balanced')
  const [showCustom, setShowCustom] = useState(false)

  const selection = onSelectionChange ? selectedIds : internalSelection

  const handleToggle = (id: string) => {
    let newSelection: string[]

    if (selection.includes(id)) {
      newSelection = selection.filter(s => s !== id)
    } else {
      if (selection.length >= maxSelect) {
        // 已达到最大选择数量，不移除其他选项
        return
      }
      newSelection = [...selection, id]
    }

    if (onSelectionChange) {
      onSelectionChange(newSelection)
    } else {
      setInternalSelection(newSelection)
    }
  }

  const handleUseRecommended = () => {
    const recommended = getRecommendedPersonas(preference)
    const ids = recommended.slice(0, maxSelect).map(p => p.id)

    if (onSelectionChange) {
      onSelectionChange(ids)
    } else {
      setInternalSelection(ids)
    }
    setShowCustom(false)
  }

  const handleClearAll = () => {
    if (onSelectionChange) {
      onSelectionChange([])
    } else {
      setInternalSelection([])
    }
  }

  const selectedPersonas = getSelectedPersonas(selection)

  // 按类别分组
  const groupedPersonas: Record<string, PersonaType[]> = {
    beginner: PERSONA_TYPES.filter(p => p.category === 'beginner'),
    peer: PERSONA_TYPES.filter(p => p.category === 'peer'),
    critical: PERSONA_TYPES.filter(p => p.category === 'critical'),
    expert: PERSONA_TYPES.filter(p => p.category === 'expert')
  }

  const categoryNames: Record<string, { zh: string; en: string }> = {
    beginner: { zh: '初学者', en: 'Beginner' },
    peer: { zh: '同行者', en: 'Peer' },
    critical: { zh: '质疑者', en: 'Critical' },
    expert: { zh: '专家', en: 'Expert' }
  }

  if (compact) {
    return (
      <div className="bg-[var(--bg-secondary)] rounded-xl p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="flex items-center gap-2 text-sm font-medium">
            <AppIcon name="users" tone="violet" size={16} />
            {lang === 'zh' ? '问答角色' : 'Personas'}
          </span>
          <span className="text-xs text-[var(--text-secondary)]">
            {selection.length} / {maxSelect}
          </span>
        </div>

        {selectedPersonas.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {selectedPersonas.map(persona => (
              <span
                key={persona.id}
                className="inline-flex items-center gap-1 px-2 py-1 bg-[var(--accent)]/10 text-[var(--accent)] rounded text-xs"
              >
                <AppIcon {...getPersonaIcon(persona)} size={14} />
                {persona.name[lang]}
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--text-secondary)]">
            {lang === 'zh' ? '使用默认角色组合' : 'Using default personas'}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* 快速选择 */}
      <div className="bg-[var(--bg-secondary)] rounded-xl p-4">
        <h4 className="flex items-center gap-2 font-semibold mb-3">
          <AppIcon name="target" tone="blue" size={18} />
          {lang === 'zh' ? '快速选择' : 'Quick Select'}
        </h4>

        <div className="grid grid-cols-3 gap-2 mb-3">
          {([
            { key: 'beginner', label: { zh: '简单', en: 'Easy' } },
            { key: 'balanced', label: { zh: '平衡', en: 'Balanced' } },
            { key: 'challenging', label: { zh: '挑战', en: 'Challenge' } }
          ] as const).map(({ key, label }) => (
            <button
              type="button"
              key={key}
              onClick={() => {
                setPreference(key)
                const recommended = getRecommendedPersonas(key)
                const ids = recommended.slice(0, maxSelect).map(p => p.id)
                if (onSelectionChange) {
                  onSelectionChange(ids)
                } else {
                  setInternalSelection(ids)
                }
                setShowCustom(false)
              }}
              className={`p-3 rounded-lg border-2 transition-all text-center ${
                preference === key && !showCustom
                  ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                  : 'border-[var(--border)] hover:border-[var(--accent)]/50'
              }`}
            >
              <div className="text-sm font-medium">{label[lang]}</div>
              <div className="text-xs text-[var(--text-secondary)] mt-1">
                {key === 'beginner' ? (lang === 'zh' ? '初学者+同行+专家' : 'Beginner+Peer+Expert') :
                 key === 'balanced' ? (lang === 'zh' ? '混合搭配' : 'Mixed') :
                 (lang === 'zh' ? '同行+质疑+专家' : 'Peer+Critical+Expert')}
              </div>
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setShowCustom(!showCustom)}
            className="text-sm text-[var(--accent)] hover:underline"
          >
            <span className="inline-flex items-center gap-1">
              {showCustom ? (lang === 'zh' ? '隐藏自定义选项' : 'Hide custom') : (lang === 'zh' ? '自定义角色' : 'Custom personas')}
              <AppIcon name={showCustom ? 'chevronUp' : 'chevronDown'} size={14} />
            </span>
          </button>

          {selection.length > 0 && (
            <button
              type="button"
              onClick={handleClearAll}
              className="text-sm text-[var(--status-danger-fg)] hover:underline"
            >
              {lang === 'zh' ? '清除选择' : 'Clear all'}
            </button>
          )}
        </div>
      </div>

      {/* 自定义选择 */}
      {showCustom && (
        <div className="card animate-fade-in">
          <div className="flex items-center justify-between mb-4">
            <h4 className="flex items-center gap-2 font-semibold">
              <AppIcon name="users" tone="violet" size={18} />
              {lang === 'zh' ? '自定义角色' : 'Custom Personas'}
            </h4>
            <span className="text-sm text-[var(--text-secondary)]">
              {selection.length} / {maxSelect}
            </span>
          </div>

          {(Object.entries(groupedPersonas) as [string, PersonaType[]][]).map(([category, personas]) => (
            <div key={category} className="mb-4 last:mb-0">
              <div className="flex items-center gap-2 mb-2">
                <AppIcon {...categoryIcons[category]} size={18} />
                <span className="text-sm font-medium">{categoryNames[category][lang]}</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {personas.map(persona => {
                  const isSelected = selection.includes(persona.id)
                  return (
                    <button
                      type="button"
                      key={persona.id}
                      onClick={() => handleToggle(persona.id)}
                      disabled={!isSelected && selection.length >= maxSelect}
                      aria-pressed={isSelected}
                      className={`p-3 rounded-lg border-2 transition-all text-left ${
                        isSelected
                          ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                          : 'border-[var(--border)] hover:border-[var(--accent)]/50'
                      } ${!isSelected && selection.length >= maxSelect ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <AppIcon {...getPersonaIcon(persona)} size={20} />
                        <span className="font-medium text-sm">{persona.name[lang]}</span>
                        {isSelected && (
                          <AppIcon name="check" tone="green" size={16} className="ml-auto" />
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {persona.description[lang]}
                      </p>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}

          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={handleUseRecommended}
              className="btn-secondary flex-1"
            >
              {lang === 'zh' ? `使用推荐组合 (${preference === 'beginner' ? '简单' : preference === 'balanced' ? '平衡' : '挑战'})` : `Use recommended (${preference})`}
            </button>
          </div>
        </div>
      )}

      {/* 当前选择 */}
      {selectedPersonas.length > 0 && !showCustom && (
        <div className="bg-[var(--bg-secondary)] rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h4 className="flex items-center gap-2 font-semibold text-sm">
              <AppIcon name="success" tone="green" size={16} />
              {lang === 'zh' ? '已选择' : 'Selected'}
            </h4>
            <button
              type="button"
              onClick={() => setShowCustom(true)}
              className="text-xs text-[var(--accent)] hover:underline"
            >
              {lang === 'zh' ? '修改' : 'Edit'}
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {selectedPersonas.map(persona => (
              <span
                key={persona.id}
                className="inline-flex items-center gap-2 px-3 py-2 bg-[var(--accent)]/10 text-[var(--accent)] rounded-lg"
              >
                <AppIcon {...getPersonaIcon(persona)} size={18} />
                <span className="font-medium">{persona.name[lang]}</span>
              </span>
            ))}
          </div>

          <p className="text-xs text-[var(--text-secondary)] mt-3">
            {lang === 'zh'
              ? 'AI 将从以上角色的视角提出问题，帮助你全面理解书籍内容'
              : 'AI will ask questions from these perspectives to help you understand the book comprehensively'}
          </p>
        </div>
      )}
    </div>
  )
}
