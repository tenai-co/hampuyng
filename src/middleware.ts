import { NextResponse, type NextRequest } from 'next/server'

/**
 * 방문자 구분 쿠키.
 *
 * 공개 시연 주소(Netlify)에서는 저장소를 방문자별로 나눈다(src/lib/db.ts 의 Blobs 경로).
 * 한 방문자가 넣은 공고문·초안이 다른 방문자에게 보이면 안 되기 때문이다.
 * 쿠키 값은 요청 머리말 x-hp-visitor 로 넘겨 서버 코드가 읽는다. 바깥에서 보낸 같은 이름의
 * 머리말은 여기서 덮어쓴다.
 */
const COOKIE = 'hp_visitor'
const VALID = /^[0-9a-f-]{36}$/

export function middleware(req: NextRequest) {
  const existing = req.cookies.get(COOKIE)?.value
  const id = existing && VALID.test(existing) ? existing : crypto.randomUUID()

  const headers = new Headers(req.headers)
  headers.set('x-hp-visitor', id)

  const res = NextResponse.next({ request: { headers } })
  if (id !== existing) {
    res.cookies.set(COOKIE, id, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.nextUrl.protocol === 'https:',
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    })
  }
  return res
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
