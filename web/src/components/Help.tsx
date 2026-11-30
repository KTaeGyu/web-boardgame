/**
 * (?) 도움말. 플레이어가 알아야 할 해설·사용법을 이 단추 하나로 단다.
 *
 * 마우스는 올리면 뜨고, 누르면 고정된다. 손가락은 누르면 뜨고 바깥을 누르면 닫힌다 —
 * 읽을 거리가 몇 줄이라 설정 칸의 1초 말풍선으로는 다 못 읽는다.
 *
 * 말풍선은 body 에 띄운다. 판은 CSS zoom 으로 키우고 줄여서, 그 안에 fixed 로 두면
 * 좌표가 배율만큼 어긋난다.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { useEscape } from '../lib/useEscape.ts'

const HAS_HOVER = window.matchMedia('(hover: hover)').matches
const WIDTH = 260

interface Props {
  /** 보여 줄 글. 줄바꿈은 그대로 줄이 된다. */
  text: string
  /** 화면 읽기 도구가 부를 이름. */
  label?: string
  /** 제목 한 줄. */
  title?: string
}

export function Help({ text, label = '도움말', title }: Props) {
  const button = useRef<HTMLButtonElement>(null)
  const [hover, setHover] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [spot, setSpot] = useState<{ left: number; top?: number; bottom?: number } | null>(null)
  const open = hover || pinned

  const place = useCallback(() => {
    const rect = button.current?.getBoundingClientRect()
    if (!rect) return
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - WIDTH / 2), window.innerWidth - WIDTH - 8)
    const below = window.innerHeight - rect.bottom
    setSpot(below < 180 && rect.top > below ? { left, bottom: window.innerHeight - rect.top + 6 } : { left, top: rect.bottom + 6 })
  }, [])

  useEffect(() => {
    if (open) place()
  }, [open, place, text])

  useEscape(pinned, useCallback(() => setPinned(false), []))

  useEffect(() => {
    if (!pinned) return
    const away = (event: Event) => {
      if (!button.current?.contains(event.target as Node)) setPinned(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('touchstart', away)
    window.addEventListener('scroll', away, true)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('touchstart', away)
      window.removeEventListener('scroll', away, true)
    }
  }, [pinned])

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`help ${open ? 'help--open' : ''}`}
        aria-label={label}
        aria-expanded={open}
        onMouseEnter={HAS_HOVER ? () => setHover(true) : undefined}
        onMouseLeave={HAS_HOVER ? () => setHover(false) : undefined}
        onClick={(event) => {
          event.stopPropagation()
          setPinned((was) => !was)
        }}
      >
        ?
      </button>
      {open &&
        spot &&
        createPortal(
          <div className="help-tip" role="tooltip" style={{ ...spot, width: WIDTH }}>
            {title && <strong className="help-tip__title">{title}</strong>}
            {text}
          </div>,
          document.body,
        )}
    </>
  )
}
