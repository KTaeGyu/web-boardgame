/**
 * 화면 크기 — 작게 · 보통 · 크게.
 *
 * 값을 하나씩 바꿔 잡으면 규칙이 수십 개로 늘고 어디 하나는 반드시 어긋나므로, 뿌리에서
 * 한 번에 줄이고 키운다(`:root[data-density]` 의 zoom).
 *
 * 값은 늘 `<html data-density>` 에 적혀 있고, 처음 한 벌은 index.html 이 화면이 그려지기
 * 전에 붙여 둔다 — 뒤늦게 붙이면 한 칠은 보통 크기로 나왔다가 바뀐다. 테마와 같은 방식이다.
 */

import { useEffect, useState } from 'react'

export const DENSITIES = [
  { id: 'compact', label: '작게' },
  { id: 'normal', label: '보통' },
  { id: 'large', label: '크게' },
] as const

export type Density = (typeof DENSITIES)[number]['id']

const KEY = 'the-gang:density'

function parse(value: string | null | undefined): Density {
  return value === 'compact' || value === 'large' ? value : 'normal'
}

function apply(density: Density): void {
  if (density === 'normal') delete document.documentElement.dataset.density
  else document.documentElement.dataset.density = density
}

export function useDensity(): { density: Density; set: (next: Density) => void } {
  const [density, setDensity] = useState<Density>(() => parse(document.documentElement.dataset.density))

  // 다른 탭에서 바꾼 것도 따라간다. 같은 사람이 두 창을 띄워 놓는 일이 흔하다.
  useEffect(() => {
    const follow = (event: StorageEvent) => {
      if (event.key !== KEY) return
      const next = parse(event.newValue)
      apply(next)
      setDensity(next)
    }
    window.addEventListener('storage', follow)
    return () => window.removeEventListener('storage', follow)
  }, [])

  const set = (next: Density) => {
    apply(next)
    try {
      localStorage.setItem(KEY, next)
    } catch {
      /* 기억하지 못할 뿐이다 */
    }
    setDensity(next)
  }

  return { density, set }
}
