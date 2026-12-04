/**
 * Claude API 제공자 (제안서 4-4 "외부 상용 AI")
 *
 * SDK를 쓰지 않고 Messages API를 fetch로 직접 호출한다.
 * 군청 내부망 배포 시 의존성을 최소화하기 위함이다.
 */
import type { GenerateRequest, GenerateResult, Provider } from './provider'

const API_URL = 'https://api.anthropic.com/v1/messages'
const API_VERSION = '2023-06-01'

/**
 * 응답 길이 상한. 현재 세대 모델은 답하기 전에 생각하는 과정(thinking)을 거치고, 그 토큰도
 * 이 상한에서 빠진다. 4096 으로는 초안 한 단계를 다 쓰기 전에 잘릴 수 있어 16000 으로 둔다
 * (스트리밍 없이 HTTP 시간 초과에 걸리지 않는 권장 범위).
 */
export const DEFAULT_MAX_TOKENS = 16000

/**
 * 안전 정책으로 거절되면 같은 요청을 다른 모델로 다시 돌리는 서버 기능(server-side fallback)을
 * 켤 모델. 이 기능을 받는 모델만 적는다 — 다른 모델에 보내면 400 이 난다.
 */
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-opus-5'])
const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

export class AnthropicProvider implements Provider {
  readonly mode = 'anthropic' as const

  constructor(
    readonly model: string,
    private apiKey: string,
  ) {}

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    if (!this.apiKey) {
      throw new Error('Claude API 키가 설정되지 않았습니다. 설정 화면에서 키를 입력하거나 데모 모드로 전환하십시오.')
    }

    const useFallback = FALLBACK_MODELS.has(this.model)
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': API_VERSION,
        ...(useFallback ? { 'anthropic-beta': FALLBACK_BETA } : {}),
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: req.maxTokens ?? DEFAULT_MAX_TOKENS,
        system: req.system,
        messages: [{ role: 'user', content: req.prompt }],
        ...(useFallback ? { fallbacks: 'default' } : {}),
      }),
    })

    if (!res.ok) {
      const body = await res.text()
      throw new Error(`Claude API 호출 실패 (${res.status}): ${body.slice(0, 300)}`)
    }

    const data = (await res.json()) as {
      model?: string
      stop_reason?: string | null
      stop_details?: { category?: string | null } | null
      content?: { type: string; text?: string }[]
    }

    // 멈춘 이유를 먼저 본다. 잘리거나 거절된 응답을 정상 초안처럼 화면에 내면 안 된다.
    // 여기서 던진 오류는 호출부(src/lib/ai/index.ts)가 잡아 화면에 사유와 함께 알린다.
    if (data.stop_reason === 'refusal') {
      const cat = data.stop_details?.category ? ` (분류: ${data.stop_details.category})` : ''
      throw new Error(`Claude가 안전 정책에 따라 이 요청에 답하지 않았습니다${cat}. 요청 내용을 확인하십시오.`)
    }
    if (data.stop_reason === 'max_tokens') {
      throw new Error('응답이 길이 상한에 걸려 중간에 잘렸습니다. 작업을 더 작게 나누어 다시 실행하십시오.')
    }

    if (data.stop_reason === 'model_context_window_exceeded') {
      throw new Error('입력과 응답을 합친 길이가 모델 한도를 넘었습니다. 공고문이나 근거 자료를 줄여 다시 실행하십시오.')
    }

    const text = (data.content ?? [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('')

    // 글이 한 줄도 없는 응답(생각 과정만 온 경우 등)을 빈 초안으로 저장하지 않는다.
    if (!text.trim()) {
      throw new Error('Claude 응답에 본문이 없었습니다. 다시 실행하십시오.')
    }

    // 거절 뒤 대체 모델이 답했으면 실제로 답한 모델 이름을 돌려준다.
    return { text, mode: this.mode, model: data.model ?? this.model }
  }
}
