import { createContext, useContext } from 'react'
import { ROUND_COLOR, type Round } from '@the-gang/shared'

/**
 * 토큰 번호 → 적힌 별 수. 10인 공식 규칙에서는 번호(정체)와 별 수(보이는 숫자)가 다르다
 * (0·0·1~8). 판 화면이 한 번 깔아 두면 어느 토큰이든 별 수로 그린다.
 */
export const TokenLabels = createContext<readonly number[] | null>(null)

interface Props {
  value: number
  round: Round
  locked?: boolean
  /** 한 번 정해지면 주인이 바뀌지 않는 토큰. 집기 전부터 알아야 한다. */
  stuck?: boolean
  /**
   * 지금은 아무것도 누를 수 없다. 내 토큰이 날아가는 중이라 쥔 것을 내려놓을 수 없고,
   * 눌러 봐야 거절당한다. 흔들리는 것보다 잠긴 편이 낫다.
   */
  busy?: boolean
  /** 내가 쥐고 있는 토큰. 누르면 가져오는 것이 아니라 내려놓는다. */
  mine?: boolean
  onClick?: () => void
  /** 지난 라운드에 확정된 토큰. 눌리지 않고 작게 표시한다. */
  settled?: boolean
  /** 「가져간 횟수」. 2번 이상일 때만 숫자가 붙는다. */
  takes?: number | null
  innerRef?: (node: HTMLElement | null) => void
}

/**
 * 토큰. 숫자가 클수록 「내 손이 세다」는 선언이다.
 *
 * 라운드마다 색이 다르고, 그 색이 이력에서 몇 라운드의 판단이었는지 알려주는 유일한 단서다.
 */
export function Token({
  value,
  round,
  locked = false,
  stuck = false,
  busy = false,
  mine = false,
  onClick,
  settled = false,
  takes = null,
  innerRef,
}: Props) {
  const labels = useContext(TokenLabels)
  const shown = labels?.[value - 1] ?? value
  const classes = [
    'token',
    `token--${ROUND_COLOR[round]}`,
    settled ? 'token--settled' : '',
    stuck ? 'token--stuck' : '',
    locked ? 'token--locked' : '',
    busy ? 'token--busy' : '',
  ]
    .filter(Boolean)
    .join(' ')

  if (settled || !onClick) {
    return (
      <span
        className={classes}
        ref={innerRef}
        aria-label={`${round}라운드 ${shown}번 토큰${takes !== null && takes >= 2 ? ` (${takes}번 가져감)` : ''}${
          stuck ? ' (한 번 정해지면 바뀌지 않음)' : ''
        }`}
      >
        {shown}
        {takes !== null && takes >= 2 && <span className="token__takes">×{takes}</span>}
      </span>
    )
  }

  return (
    <button
      type="button"
      className={classes}
      ref={innerRef as (node: HTMLButtonElement | null) => void}
      onClick={onClick}
      /*
       * 붙박이는 잠긴 것처럼 보이지만 눌리기는 해야 한다 — 눌러야 서버가 왜 안 되는지
       * 답해 준다. 아무 반응도 없는 단추는 고장으로 보인다.
       */
      disabled={busy || (locked && !stuck)}
      aria-label={`${shown}번 토큰 ${mine ? '내려놓기' : '가져오기'}${
        stuck ? ' — 한 번 정해지면 바뀌지 않습니다' : ''
      }`}
      title={
        stuck
          ? '한 번 정해지면 바뀌지 않는 토큰입니다'
          : mine
            ? '누르면 가운데로 돌려놓습니다'
            : undefined
      }
    >
      {shown}
    </button>
  )
}

/** 아직 아무 판단도 하지 않은 라운드 자리. 이력의 길이를 일정하게 유지한다. */
export function TokenBlank({ round }: { round: Round }) {
  return <span className={`token token--blank token--${ROUND_COLOR[round]}`} aria-hidden="true" />
}

/**
 * 누군가 가져간 자리.
 *
 * 가운데 더미에서 나간 토큰의 빈 구멍이다. 이력의 빈칸(TokenBlank)과 달리 **토큰과
 * 똑같은 크기**여야 한다 — 이것은 「없음」을 보이는 것이 아니라 **남은 것들이 제자리에
 * 서 있게 하는 것**이 일이라, 조금이라도 작으면 옆의 것들이 그만큼 밀린다.
 */
export function TokenHole() {
  return <span className="token token--hole" aria-hidden="true" />
}
