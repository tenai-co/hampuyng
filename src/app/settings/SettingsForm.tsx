'use client'

import { startTransition, useActionState, useState } from 'react'
import { saveSettings, type SettingsResult } from '@/app/actions/settings'
import { DEFAULT_GEMINI_MODEL } from '@/lib/ai/gemini'
import { Card, Notice } from '@/components/ui'
import { AI_MODE_LABELS, type AiMode, type Settings } from '@/lib/types'

const INPUT =
  'w-full rounded border border-ink-300 px-2.5 py-1.5 text-[13px] outline-none focus:border-gov-500 focus:ring-2 focus:ring-gov-500/15'
const LABEL = 'mb-1 block text-[11px] font-semibold text-ink-600'

/** 설정 화면에서 고를 수 있는 Claude 모델(현재 세대). */
const CURRENT_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']

/**
 * 설정 화면에서 고를 수 있는 Gemini 모델. Google 모델 목록(2026-12-04 확인) 기준이다.
 * Gemini 4 계열은 목록에 "Stable" 표시가 없어, 기본값은 Stable 로 표시된 gemini-3.8-flash 로 둔다.
 */
const GEMINI_MODELS: { id: string; desc: string }[] = [
  { id: 'gemini-4-carbon', desc: '가장 강한 추론' },
  { id: 'gemini-4-hydrogen', desc: 'Google 권장 최신' },
  { id: 'gemini-3.8-flash', desc: '정식 출시판 · 기본' },
  { id: 'gemini-3.5-flash-lite', desc: '가장 빠름 · 저렴' },
]

const MODE_DESC: Record<AiMode, string> = {
  demo: '키 없이 전 기능이 동작합니다. 외부로 자료를 전송하지 않습니다.',
  anthropic: '외부 상용 AI를 호출합니다. 자료 창고 검색 결과만 전송됩니다.',
  gemini: '외부 상용 AI(Google)를 호출합니다. 자료 창고 검색 결과만 전송됩니다.',
  local: '군청 내부 서버의 모델을 호출합니다. 자료가 내부망을 벗어나지 않습니다.',
}

export function SettingsForm({
  settings,
  hasKey,
  hasGeminiKey,
}: {
  /** 키 원문은 받지 않는다(page.tsx 에서 빼고 넘긴다). */
  settings: Omit<Settings, 'anthropicApiKey' | 'geminiApiKey'>
  hasKey: boolean
  hasGeminiKey: boolean
}) {
  const [state, action, pending] = useActionState<SettingsResult | null, FormData>(saveSettings, null)
  const [mode, setMode] = useState<AiMode>(settings.aiMode)
  const geminiModel = settings.geminiModel || DEFAULT_GEMINI_MODEL

  return (
    // <form action={…}> 로 넘기면 React 19가 저장 뒤 폼을 처음 상태로 되돌린다. 그러면 화면에는 고른 모드의
    // 칸이 그대로 보이는데 라디오 단추만 처음 값(예: 데모)으로 돌아가, 다음 저장 때 엉뚱한 모드가 저장된다.
    // 그래서 제출을 직접 받아 액션을 부른다(폼을 되돌리지 않는다).
    // method="post": 자바스크립트가 붙기 전에 눌려도 키가 주소창(GET 질의)으로 나가지 않게 한다.
    <form
      method="post"
      onSubmit={(e) => {
        e.preventDefault()
        const formEl = e.currentTarget
        const data = new FormData(formEl)
        // 보낸 뒤 키 칸은 비운다 — "저장된 키 있음" 안내와 채워진 칸이 함께 보이지 않게.
        formEl.querySelectorAll<HTMLInputElement>('input[type=password]').forEach((el) => (el.value = ''))
        startTransition(() => action(data))
      }}
    >
      <Card title="AI 모드" desc="적용 AI는 보안 요건을 확인한 뒤 확정합니다.">
        <div className="space-y-2">
          {(['demo', 'anthropic', 'gemini', 'local'] as const).map((m) => (
            <label
              key={m}
              className={`flex cursor-pointer gap-3 rounded border px-3.5 py-3 transition ${
                mode === m ? 'border-gov-500 bg-gov-50' : 'border-ink-200 hover:bg-ink-50'
              }`}
            >
              <input
                type="radio"
                name="aiMode"
                value={m}
                checked={mode === m}
                onChange={() => setMode(m)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-gov-600"
              />
              <div className="min-w-0">
                <p className="text-[12.5px] font-semibold text-ink-800">{AI_MODE_LABELS[m]}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-ink-500">{MODE_DESC[m]}</p>
              </div>
            </label>
          ))}
        </div>

        {mode === 'anthropic' && (
          <div className="mt-4 space-y-2.5 rounded border border-ink-200 bg-ink-50 px-3.5 py-3">
            <div>
              <label className={LABEL}>
                API 키 {hasKey && <span className="font-normal text-ok-600">— 저장된 키 있음 (비워 두면 유지)</span>}
              </label>
              <input
                name="anthropicApiKey"
                type="password"
                autoComplete="off"
                placeholder={hasKey ? '••••••••••••  (변경할 때만 입력)' : 'sk-ant-...'}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>모델</label>
              <select name="anthropicModel" defaultValue={settings.anthropicModel} className={INPUT}>
                <option value="claude-opus-5-5">claude-opus-5-5 — 가장 높은 품질</option>
                <option value="claude-sonnet-5-5">claude-sonnet-5-5 — 균형</option>
                <option value="claude-haiku-5-5">claude-haiku-5-5 — 가장 빠름</option>
                {/* 예전에 저장된 모델 이름은 목록에 없어도 그대로 보이게 한다(저장 시 바뀌지 않게). */}
                {!CURRENT_MODELS.includes(settings.anthropicModel) && (
                  <option value={settings.anthropicModel}>{settings.anthropicModel} — 이전 세대</option>
                )}
              </select>
            </div>
          </div>
        )}

        {mode === 'gemini' && (
          <div className="mt-4 space-y-2.5 rounded border border-ink-200 bg-ink-50 px-3.5 py-3">
            <div>
              <label className={LABEL}>
                API 키 {hasGeminiKey && <span className="font-normal text-ok-600">— 저장된 키 있음 (비워 두면 유지)</span>}
              </label>
              <input
                name="geminiApiKey"
                type="password"
                autoComplete="off"
                placeholder={hasGeminiKey ? '••••••••••••  (변경할 때만 입력)' : 'Google AI Studio에서 발급한 키'}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>모델</label>
              <select name="geminiModel" defaultValue={geminiModel} className={INPUT}>
                {GEMINI_MODELS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.id} — {g.desc}
                  </option>
                ))}
                {/* 목록에 없는 예전 값은 그대로 보이게 한다(저장 시 바뀌지 않게). */}
                {!GEMINI_MODELS.some((g) => g.id === geminiModel) && (
                  <option value={geminiModel}>{geminiModel} — 이전 값</option>
                )}
              </select>
            </div>
          </div>
        )}

        {mode === 'local' && (
          <div className="mt-4 space-y-2.5 rounded border border-ink-200 bg-ink-50 px-3.5 py-3">
            <div>
              <label className={LABEL}>서버 주소 — OpenAI 호환 엔드포인트</label>
              <input name="localBaseUrl" defaultValue={settings.localBaseUrl} className={INPUT} />
              <p className="mt-0.5 text-[10px] text-ink-400">
                Ollama 기본값: http://localhost:11434/v1 · vLLM/LM Studio도 동일 규격입니다.
              </p>
            </div>
            <div>
              <label className={LABEL}>모델명</label>
              <input name="localModel" defaultValue={settings.localModel} className={INPUT} />
              <p className="mt-0.5 text-[10px] text-ink-400">
                젬마4 등 공개 모델을 내부 서버에 설치한 경우 해당 모델명을 입력하십시오.
              </p>
            </div>
          </div>
        )}

        <div className="mt-4 border-t border-ink-200 pt-4">
          <label className={LABEL}>담당자 이름 — 감사 이력에 기록됩니다</label>
          <input name="currentUser" defaultValue={settings.currentUser} className={INPUT} />
        </div>

        {state && (
          <div className="mt-3">
            <Notice tone={state.ok ? 'ok' : 'bad'}>{state.message}</Notice>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-ink-200 pt-4">
          <p className="text-[10.5px] text-ink-400">최종 수정 {settings.updatedAt.slice(0, 16).replace('T', ' ')}</p>
          <button
            type="submit"
            disabled={pending}
            className="rounded bg-gov-600 px-5 py-2 text-xs font-semibold text-white hover:bg-gov-700 disabled:bg-ink-300"
          >
            {pending ? '저장 중…' : '설정 저장'}
          </button>
        </div>
      </Card>
    </form>
  )
}
