'use client'

import { useFormStatus } from 'react-dom'

/**
 * 삭제 단추 — 누르면 확인 창을 띄우고, 확인해야만 서버 액션을 보낸다.
 * 공고 분석·초안처럼 되돌릴 수 없는 기록을 지울 때 쓴다.
 */
function Inner({ label }: { label: string }) {
  const { pending } = useFormStatus()
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded border border-bad-500/40 px-3 py-2 text-xs font-semibold text-bad-600 transition hover:bg-bad-50 disabled:opacity-50"
    >
      {pending ? '삭제 중…' : label}
    </button>
  )
}

export function DeleteButton({
  action,
  name,
  value,
  label,
  confirmText,
}: {
  action: (form: FormData) => Promise<void>
  name: string
  value: string
  label: string
  confirmText: string
}) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(confirmText)) e.preventDefault()
      }}
    >
      <input type="hidden" name={name} value={value} />
      <Inner label={label} />
    </form>
  )
}
