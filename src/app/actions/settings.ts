'use server'

import { revalidatePath } from 'next/cache'
import { DEFAULT_GEMINI_MODEL } from '@/lib/ai/gemini'
import { logAudit, read, update } from '@/lib/db'
import type { AiMode } from '@/lib/types'

/** 설정 화면에서 고를 수 있는 모드(SettingsForm 과 같아야 한다). Claude API 모드는 뺐다 — 저장된 Claude 키·모델은 건드리지 않는다. */
const SELECTABLE_MODES: AiMode[] = ['demo', 'gemini', 'local']

export interface SettingsResult {
  ok: boolean
  message: string
}

export async function saveSettings(_prev: SettingsResult | null, form: FormData): Promise<SettingsResult> {
  const current = await read('settings')
  const rawMode = form.get('aiMode')
  // 고른 모드가 없으면(예: 화면에서 뺀 모드가 저장돼 있던 경우) 데모로 바꿔 저장하지 않고 고르게 한다.
  if (rawMode === null) {
    return { ok: false, message: 'AI 모드를 하나 고르십시오.' }
  }
  // 화면에 없는 값은 저장하지 않는다. Claude API 모드는 화면에서 뺐으므로(2026-12-04) 저장도 막는다.
  if (!SELECTABLE_MODES.includes(String(rawMode) as AiMode)) {
    return { ok: false, message: `선택할 수 없는 AI 모드입니다: ${String(rawMode).slice(0, 30)}` }
  }
  const aiMode = String(rawMode) as AiMode

  // Gemini 키도 같은 규칙 — 비워 두면 기존 키를 지키고, 화면에는 마스킹만 보인다.
  const geminiKeyInput = String(form.get('geminiApiKey') ?? '')
  const geminiApiKey = geminiKeyInput === '' ? (current.geminiApiKey ?? '') : geminiKeyInput.trim()
  const geminiModel = String(form.get('geminiModel') ?? current.geminiModel ?? DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL

  if (aiMode === 'gemini' && !geminiApiKey) {
    return { ok: false, message: 'Gemini API 모드를 쓰려면 API 키가 필요합니다. 키를 입력하거나 다른 모드를 선택하십시오.' }
  }

  const next = {
    ...current,
    aiMode,
    geminiApiKey,
    geminiModel,
    localBaseUrl: String(form.get('localBaseUrl') ?? current.localBaseUrl).trim(),
    localModel: String(form.get('localModel') ?? current.localModel).trim(),
    currentUser: String(form.get('currentUser') ?? current.currentUser).trim() || current.currentUser,
    updatedAt: new Date().toISOString(),
  }

  await update('settings', () => next)
  await logAudit({
    actor: next.currentUser,
    action: 'AI 모드 변경',
    target: aiMode,
    detail:
      aiMode === 'demo'
        ? '데모 모드 — 외부 전송 없음'
        : aiMode === 'gemini'
          ? `Gemini API / 모델 ${next.geminiModel}`
          : `로컬 설치형 / ${next.localBaseUrl} / 모델 ${next.localModel}`,
    aiMode,
  })

  revalidatePath('/settings')
  revalidatePath('/')
  return { ok: true, message: '설정을 저장했습니다.' }
}

export async function saveRoiAssumptions(form: FormData): Promise<void> {
  const current = await read('settings')
  const num = (k: string, fallback: number) => {
    const v = Number(form.get(k))
    return Number.isFinite(v) && v >= 0 ? v : fallback
  }

  await update('settings', (s) => ({
    ...s,
    roi: {
      hoursPerCall: num('hoursPerCall', current.roi.hoursPerCall),
      reductionRate: num('reductionRate', current.roi.reductionRate),
      callsPerYear: num('callsPerYear', current.roi.callsPerYear),
      hourlyCost: num('hourlyCost', current.roi.hourlyCost),
      outsourcingCostPerCall: num('outsourcingCostPerCall', current.roi.outsourcingCostPerCall),
      projectCost: num('projectCost', current.roi.projectCost),
    },
    updatedAt: new Date().toISOString(),
  }))

  await logAudit({
    actor: current.currentUser,
    action: 'ROI 전제값 수정',
    target: '성과 측정',
    detail: `투입시간 ${form.get('hoursPerCall')}h / 절감률 ${form.get('reductionRate')}% / 연 ${form.get('callsPerYear')}건`,
  })

  revalidatePath('/metrics')
}
