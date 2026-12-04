/**
 * Gemini API 제공자 (외부 상용 AI)
 *
 * Claude 제공자와 같은 이유로 SDK를 쓰지 않고 generateContent REST를 fetch로 직접 호출한다.
 * 규격: https://ai.google.dev/api/generate-content (2026-12-04 확인)
 */
import type { GenerateRequest, GenerateResult, Provider } from './provider'

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

/** 설정에 값이 없을 때 쓰는 모델 — Google 모델 목록에서 "Stable"로 표시된 모델이다. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash'

/** 응답 길이 상한. Claude 제공자와 맞춘다(생각 과정이 있는 모델은 그 몫도 필요하다). */
export const DEFAULT_MAX_TOKENS = 16000

/** 정상 종료가 아닌 finishReason 을 사람이 읽을 말로 바꾼다. */
function finishMessage(reason: string): string {
  switch (reason) {
    case 'MAX_TOKENS':
      return '응답이 길이 상한에 걸려 중간에 잘렸습니다. 작업을 더 작게 나누어 다시 실행하십시오.'
    case 'SAFETY':
    case 'PROHIBITED_CONTENT':
    case 'BLOCKLIST':
    case 'SPII':
      return `Gemini가 안전 정책에 따라 응답을 멈췄습니다 (사유: ${reason}). 요청 내용을 확인하십시오.`
    case 'RECITATION':
      return 'Gemini가 저작물 인용 우려로 응답을 멈췄습니다 (사유: RECITATION). 다시 실행하거나 요청을 바꾸십시오.'
    default:
      return `Gemini 응답이 정상적으로 끝나지 않았습니다 (사유: ${reason}). 다시 실행하십시오.`
  }
}

export class GeminiProvider implements Provider {
  readonly mode = 'gemini' as const

  constructor(
    readonly model: string,
    private apiKey: string,
  ) {}

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    if (!this.apiKey) {
      throw new Error('Gemini API 키가 설정되지 않았습니다. 설정 화면에서 키를 입력하거나 데모 모드로 전환하십시오.')
    }

    const res = await fetch(`${API_BASE}/${encodeURIComponent(this.model)}:generateContent`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        // 키를 주소(?key=)에 넣지 않고 머리말로 보낸다 — 접속 기록에 키가 남지 않게.
        'x-goog-api-key': this.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
        generationConfig: { maxOutputTokens: req.maxTokens ?? DEFAULT_MAX_TOKENS },
      }),
    })

    if (!res.ok) {
      const body = await res.text()
      throw new Error(`Gemini API 호출 실패 (${res.status}): ${body.slice(0, 300)}`)
    }

    const data = (await res.json()) as {
      modelVersion?: string
      promptFeedback?: { blockReason?: string }
      candidates?: {
        finishReason?: string
        content?: { parts?: { text?: string; thought?: boolean }[] }
      }[]
    }

    // 요청 자체가 막히면 후보 답이 오지 않는다.
    if (data.promptFeedback?.blockReason) {
      throw new Error(`Gemini가 요청을 차단했습니다 (사유: ${data.promptFeedback.blockReason}). 요청 내용을 확인하십시오.`)
    }

    const cand = data.candidates?.[0]
    if (!cand) throw new Error('Gemini 응답에 답이 없었습니다. 다시 실행하십시오.')

    // 잘리거나 차단된 응답을 정상 초안처럼 내지 않는다(호출부가 사유와 함께 규칙 기반으로 대체한다).
    if (cand.finishReason && cand.finishReason !== 'STOP') {
      throw new Error(finishMessage(cand.finishReason))
    }

    // 생각 과정(thought) 조각은 빼고 본문만 합친다.
    const text = (cand.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')

    if (!text.trim()) {
      throw new Error('Gemini 응답에 본문이 없었습니다. 다시 실행하십시오.')
    }

    return { text, mode: this.mode, model: data.modelVersion ?? this.model }
  }
}
