/**
 * 기기마다 기억하는 개인 설정. 소리·테마·화면 크기는 각자 자기 파일이 있고, 그 밖의
 * 「게임을 어떻게 할지」는 여기 모은다. 계정이 아니라 이 브라우저에 남는다.
 */

import { useEffect, useState } from 'react'
import { BOT_LEVELS, type BotLevel } from '@the-gang/shared'

export interface Prefs {
  /** 결과 공개에서 내 차례가 오면 저절로 연다. */
  autoReveal: boolean
  /** 혼자 해보기의 봇 난이도. */
  botLevel: BotLevel
}

const DEFAULTS: Prefs = { autoReveal: false, botLevel: 'normal' }
const KEY = 'the-gang:prefs'
const EVENT = 'the-gang:prefs'

function load(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>
    return {
      autoReveal: raw.autoReveal === true,
      botLevel: BOT_LEVELS.includes(raw.botLevel as BotLevel) ? (raw.botLevel as BotLevel) : DEFAULTS.botLevel,
    }
  } catch {
    return { ...DEFAULTS }
  }
}

export function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState<Prefs>(load)

  // 같은 창의 다른 자리(설정 창 ↔ 판)와 다른 탭이 함께 따라간다.
  useEffect(() => {
    const follow = () => setPrefs(load())
    window.addEventListener(EVENT, follow)
    window.addEventListener('storage', follow)
    return () => {
      window.removeEventListener(EVENT, follow)
      window.removeEventListener('storage', follow)
    }
  }, [])

  const set = (patch: Partial<Prefs>) => {
    const next = { ...load(), ...patch }
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      /* 기억하지 못할 뿐이다 */
    }
    setPrefs(next)
    window.dispatchEvent(new Event(EVENT))
  }

  return [prefs, set]
}
