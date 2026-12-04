/**
 * JSON 파일 저장소
 *
 * 군청 내부망 단독 서버 배포를 전제로 네이티브 의존성 없이 동작해야 하므로
 * DB 대신 data/ 디렉터리의 JSON 파일을 사용한다.
 * 최초 실행 시 seed 데이터로 자동 초기화된다.
 */
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import type {
  Announcement,
  AuditEntry,
  DiagnosisAxis,
  Draft,
  MetricRecord,
  PromptTemplate,
  ReviewRecord,
  Settings,
  StoredDocument,
  TrainingRecord,
} from './types'
import {
  seedAnnouncements,
  seedAudit,
  seedDiagnosis,
  seedDocuments,
  seedMetrics,
  seedPrompts,
  seedSettings,
  seedTraining,
} from './seed'

const PRIMARY_DIR = path.join(process.cwd(), 'data')

type Collections = {
  documents: StoredDocument[]
  announcements: Announcement[]
  drafts: Draft[]
  prompts: PromptTemplate[]
  reviews: ReviewRecord[]
  metrics: MetricRecord[]
  diagnosis: DiagnosisAxis[]
  training: TrainingRecord[]
  audit: AuditEntry[]
  settings: Settings
}

const SEEDS: { [K in keyof Collections]: () => Collections[K] } = {
  documents: seedDocuments,
  announcements: seedAnnouncements,
  drafts: () => [],
  prompts: seedPrompts,
  reviews: () => [],
  metrics: seedMetrics,
  diagnosis: seedDiagnosis,
  training: seedTraining,
  audit: seedAudit,
  settings: seedSettings,
}

/**
 * 저장 위치 결정 — 쓰기 가능한 곳을 실제로 시험해 보고 고른다.
 *
 * 이전 구현은 파일 작업 중 나오는 오류 코드(EROFS/EACCES/EPERM)를 보고 판단했는데,
 * 호스팅 환경마다 오류 코드가 달라 폴백이 걸리지 않고 화면이 500으로 죽었다.
 * 그래서 오류 코드를 추측하지 않고, 시작할 때 실제로 파일을 써 보고 결정한다.
 *
 *   1) <프로젝트>/data      — 로컬·내부망 단독 서버. 영구 저장
 *   2) Netlify Blobs         — Netlify 배포. 모든 인스턴스가 같은 저장소를 본다
 *   3) <임시디렉터리>/…      — 그 밖의 서버리스(Lambda의 /tmp 등). 인스턴스가 사는 동안만 유지
 *   4) 메모리                — 위가 모두 불가능한 경우
 *
 * 2번이 필요한 이유: 서버리스는 요청마다 다른 인스턴스가 받을 수 있다. /tmp 는 인스턴스마다
 * 따로라서, 분석을 저장한 인스턴스와 결과 화면을 그리는 인스턴스가 다르면 방금 만든
 * 공고를 찾지 못해 404 가 났다(2026-12-04 확인).
 *
 * 3·4번은 영구 저장이 아니므로 isEphemeral()이 true가 되고 화면에 경고 배너가 뜬다.
 */
type BlobStore = {
  get(key: string, opts: { type: 'json' }): Promise<unknown>
  setJSON(key: string, value: unknown): Promise<unknown>
}

type Backend =
  | { kind: 'fs'; dir: string; durable: boolean }
  | { kind: 'blobs'; store: BlobStore; durable: true }
  | { kind: 'memory'; durable: false }

const BLOB_STORE_NAME = 'hampyung-ax'

/**
 * Netlify Blobs 저장소를 연다. Netlify 밖에서는 환경 정보가 없어 예외가 나므로 null 을 돌려준다.
 * 실제로 한 번 읽어 봐서, 되는 경우에만 쓴다.
 *
 * 처음에는 공용 키 '.probe' 에 쓰고 되읽어 값이 같은지 봤는데, 인스턴스 둘이 동시에 뜨면
 * 서로의 값을 덮어써 한쪽이 "다르다"로 판정하고 /tmp 로 떨어졌다(2026-12-04 운영에서 404 재발).
 * 그래서 쓰지 않고 읽기만 한다 — 환경 정보가 없으면 읽기에서 예외가 난다. 한 번 실패하면 한 번 더 해 본다.
 */
async function openBlobStore(): Promise<BlobStore | null> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { getStore } = await import('@netlify/blobs')
      const store = getStore({ name: BLOB_STORE_NAME, consistency: 'strong' }) as unknown as BlobStore
      await store.get('.probe', { type: 'json' })
      return store
    } catch (e) {
      if (attempt === 2 && process.env.NETLIFY) {
        console.warn('[hampyung-ax] Netlify Blobs 를 열지 못했습니다.', e)
      }
    }
  }
  return null
}

/**
 * Blobs 저장 키. 공개 시연 주소에서는 방문자마다 따로 저장한다 — 한 방문자가 넣은
 * 공고문·초안이 다른 방문자에게 보이지 않게 하려는 것이다. 방문자 값은 middleware 가
 * 쿠키에서 읽어 x-hp-visitor 머리말로 넘긴다. 요청 밖에서 불리면 'shared' 를 쓴다.
 */
const VISITOR_ID = /^[0-9a-f-]{36}$/

/**
 * 시드 판 번호. 시드 내용(숫자·출처)을 고치면 올린다.
 * Blobs 는 방문자가 처음 왔을 때 시드를 저장해 두므로, 판을 올리지 않으면 이미 다녀간
 * 방문자는 고치기 전 숫자를 계속 본다. 판이 바뀌면 키가 달라져 새 시드로 다시 시작한다
 * (공개 시연 주소 전용 — 로컬·내부 서버의 data/ 폴더에는 적용되지 않는다).
 * v1: 최초 / v2: 2026-12-04 인구 30,007명·재정 여건 갱신, 시드 날짜를 적재 시각으로
 * v3: 2026-12-04 초기 제안안의 사업비·절감률 문서 5건을 [초기 제안안]·가정치로 표시
 */
const SEED_VERSION = 'v3'

async function blobKey(name: string): Promise<string> {
  try {
    const { headers } = await import('next/headers')
    const id = (await headers()).get('x-hp-visitor') ?? ''
    if (VISITOR_ID.test(id)) return `${id}/${SEED_VERSION}/${name}`
  } catch {
    // 요청 범위 밖 — 아래 공용 키를 쓴다.
  }
  return `shared/${SEED_VERSION}/${name}`
}

const FALLBACK_DIR = path.join(os.tmpdir(), 'hampyung-ax-data')

let backend: Backend | null = null
let backendPromise: Promise<Backend> | null = null

async function canWrite(dir: string): Promise<boolean> {
  const probe = path.join(dir, `.probe-${process.pid}-${Date.now().toString(36)}`)
  try {
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(probe, 'ok', 'utf-8')
    await fs.unlink(probe).catch(() => {})
    return true
  } catch {
    return false
  }
}

async function resolveBackend(): Promise<Backend> {
  if (process.env.HAMPYUNG_EPHEMERAL === '1') return { kind: 'memory', durable: false }

  if (await canWrite(PRIMARY_DIR)) return { kind: 'fs', dir: PRIMARY_DIR, durable: true }

  const blobs = await openBlobStore()
  if (blobs) return { kind: 'blobs', store: blobs, durable: true }

  if (await canWrite(FALLBACK_DIR)) {
    console.warn(
      `[hampyung-ax] '${PRIMARY_DIR}'에 기록할 수 없어 '${FALLBACK_DIR}'를 사용합니다. ` +
        `인스턴스가 재시작되면 자료가 사라집니다.`,
    )
    return { kind: 'fs', dir: FALLBACK_DIR, durable: false }
  }

  console.warn('[hampyung-ax] 쓰기 가능한 디렉터리가 없어 메모리에 저장합니다. 자료가 영구 보존되지 않습니다.')
  return { kind: 'memory', durable: false }
}

/** 휘발성 저장으로 떨어진 뒤 다시 판정하기까지의 간격. */
const RETRY_AFTER_MS = 10_000
let resolvedAt = 0

function getBackend(): Promise<Backend> {
  // 휘발성으로 떨어진 판정은 굳히지 않는다. 일시 오류로 한 번 떨어진 인스턴스가
  // 수명 내내 /tmp 를 쓰면 다른 인스턴스와 자료가 어긋난다.
  const stale = backend !== null && !backend.durable && Date.now() - resolvedAt > RETRY_AFTER_MS
  if (!backendPromise || stale) {
    backendPromise = resolveBackend().then((b) => {
      backend = b
      resolvedAt = Date.now()
      return b
    })
  }
  return backendPromise
}

/** 저장이 휘발성인지 — 화면 경고 배너 표시에 쓴다. read() 이후에 호출해야 정확하다. */
export function isEphemeral(): boolean {
  return backend !== null && !backend.durable
}

/** 방문자별로 나눠 저장하는 공개 시연 환경인지 — 화면 안내 배너 표시에 쓴다. */
export function isVisitorScoped(): boolean {
  return backend !== null && backend.kind === 'blobs'
}

function filePath(dir: string, name: keyof Collections) {
  return path.join(dir, `${name}.json`)
}

/**
 * 컬렉션별 직렬화 큐.
 *
 * Next.js는 한 화면에서 여러 read()를 동시에 실행하고, 서버 액션도 병렬로 들어온다.
 * 직렬화하지 않으면 두 가지 사고가 난다.
 *   1) 파일이 없어 동시에 시드를 쓰면 임시 파일 rename이 충돌한다 (ENOENT)
 *   2) update()의 읽기-수정-쓰기 사이에 다른 쓰기가 끼어들면 갱신이 유실된다
 * 컬렉션 단위로 순서를 강제해 두 경우를 모두 막는다.
 */
const queues = new Map<string, Promise<unknown>>()

function enqueue<T>(name: string, task: () => Promise<T>): Promise<T> {
  const prev = queues.get(name) ?? Promise.resolve()
  const next = prev.then(task, task)
  // 큐가 끊기지 않도록 실패해도 체인은 유지한다
  queues.set(
    name,
    next.catch(() => undefined),
  )
  return next
}

/** 파일 저장이 불가능할 때 쓰는 메모리 저장소. */
const memory = new Map<string, unknown>()

let tmpCounter = 0

/**
 * 컬렉션을 읽는다. 어떤 경우에도 예외를 밖으로 내보내지 않는다.
 *
 * 저장소 문제로 화면 전체가 500으로 죽는 것보다, 시드 데이터로라도 화면이 뜨는 편이 낫다.
 * 실제 오류는 서버 로그에 남겨 원인을 추적할 수 있게 한다.
 */
async function readRaw<K extends keyof Collections>(name: K): Promise<Collections[K]> {
  const be = await getBackend()

  if (be.kind === 'memory') {
    if (!memory.has(name)) memory.set(name, SEEDS[name]())
    return memory.get(name) as Collections[K]
  }

  if (be.kind === 'blobs') {
    try {
      const stored = (await be.store.get(await blobKey(name), { type: 'json' })) as Collections[K] | null
      if (stored !== null && stored !== undefined) return stored
    } catch (e) {
      // 읽기 오류일 때 시드를 덮어쓰면 쌓인 자료가 지워진다. 덮어쓰지 않고 시드만 보여 준다.
      console.error(`[hampyung-ax] '${name}' 읽기 실패(Blobs) — 이번 요청만 시드로 대체합니다.`, e)
      return SEEDS[name]() as Collections[K]
    }
    const seeded = SEEDS[name]() as Collections[K]
    await writeRaw(name, seeded)
    return seeded
  }

  try {
    const raw = await fs.readFile(filePath(be.dir, name), 'utf-8')
    return JSON.parse(raw) as Collections[K]
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code
    // 파일이 아직 없는 것은 정상 — 시드로 만든다. 그 밖의 오류는 로그로 남긴다.
    if (code !== 'ENOENT') {
      console.error(`[hampyung-ax] '${name}' 읽기 실패 — 시드로 대체합니다.`, e)
    }
    const seeded = SEEDS[name]() as Collections[K]
    await writeRaw(name, seeded)
    return seeded
  }
}

/**
 * 임시 파일에 기록한 뒤 rename 하여 중간에 끊겨도 파일이 깨지지 않게 한다.
 * 기록에 실패하면 메모리에 담아 두고 화면은 계속 살려 둔다.
 */
async function writeRaw<K extends keyof Collections>(name: K, value: Collections[K]): Promise<void> {
  const be = await getBackend()

  if (be.kind === 'memory') {
    memory.set(name, value)
    return
  }

  if (be.kind === 'blobs') {
    try {
      await be.store.setJSON(await blobKey(name), value)
    } catch (e) {
      console.error(`[hampyung-ax] '${name}' 저장 실패(Blobs).`, e)
    }
    return
  }

  const file = filePath(be.dir, name)
  const tmp = `${file}.${process.pid}.${++tmpCounter}.tmp`
  try {
    await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf-8')
    await fs.rename(tmp, file)
  } catch (e) {
    console.error(`[hampyung-ax] '${name}' 저장 실패 — 메모리에만 보관합니다.`, e)
    backend = { kind: 'memory', durable: false }
    backendPromise = Promise.resolve(backend)
    memory.set(name, value)
  }
}

/** 컬렉션 전체를 읽는다. 파일이 없으면 시드로 생성한다. */
export function read<K extends keyof Collections>(name: K): Promise<Collections[K]> {
  return enqueue(name, () => readRaw(name))
}

export function write<K extends keyof Collections>(name: K, value: Collections[K]): Promise<void> {
  return enqueue(name, () => writeRaw(name, value))
}

/** 읽고-수정하고-쓰는 패턴을 하나의 원자적 작업으로 처리한다. */
export function update<K extends keyof Collections>(
  name: K,
  mutate: (current: Collections[K]) => Collections[K],
): Promise<Collections[K]> {
  return enqueue(name, async () => {
    const current = await readRaw(name)
    const next = mutate(current)
    await writeRaw(name, next)
    return next
  })
}

/** 감사 이력 한 줄 기록 — 제안서 5-2 "검토 이력 자동 기록" */
export async function logAudit(entry: Omit<AuditEntry, 'id' | 'at'>): Promise<void> {
  await update('audit', (list) => [
    { ...entry, id: newId('AU'), at: new Date().toISOString() },
    ...list,
  ].slice(0, 500))
}

let counter = 0
/** 충돌 없는 짧은 ID. Math.random 대신 시각+카운터를 쓴다. */
export function newId(prefix: string): string {
  counter = (counter + 1) % 100000
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`
}
