import {
  NO_SUIT,
  RANK_VALUE,
  isJoker,
  isWild,
  rankLabel,
  suitSymbol,
  type Card,
  type Rank,
  type Suit,
} from '@the-gang/shared'

interface Props {
  card?: Card | null
  /** 뒷면으로 둘지. 남의 카드는 쇼다운 전까지 뒷면이다. */
  faceDown?: boolean
  size?: 'sm' | 'md'
  /** 등장 순서. 딜과 커뮤니티 공개가 한 장씩 차례로 놓이도록 늦춘다. */
  delay?: number
  /** 지금 내 족보를 이루는 카드인지. 어떤 조합인지 짚어 보여줄 때 켠다. */
  highlight?: boolean
  /** 뒤로 물릴 카드인지. 족보표에서 족보를 이루지 않는 카드를 어둡게 덮는다. */
  dim?: boolean
  /** 막 뒤집힌 카드. 결과 공개에서 자리 위의 뒷면이 앞면으로 돌아선다. */
  flip?: boolean
  /** 결과 공개에서 내가 연 카드 — 판 쪽으로 내놓는다. */
  offered?: boolean
  /** 누를 수 있는 카드(결과 공개 내 차례). */
  onClick?: () => void
}

const RED: Suit[] = ['h', 'd']

export function PlayingCard({
  card,
  faceDown = false,
  size = 'md',
  delay = 0,
  highlight = false,
  dim = false,
  flip = false,
  offered = false,
  onClick,
}: Props) {
  const classes = ['card', `card--${size}`, faceDown || !card ? 'card--back' : 'card--face']
  if (flip && card && !faceDown) classes.push('card--flip')
  if (highlight) classes.push('card--highlight')
  if (dim) classes.push('card--dim')
  if (offered) classes.push('card--offered')
  if (onClick) classes.push('card--pickable')
  const press = onClick
    ? {
        onClick: (event: { stopPropagation: () => void }) => {
          event.stopPropagation()
          onClick()
        },
        role: 'button' as const,
      }
    : {}

  if (faceDown || !card) {
    return <div className={classes.join(' ')} style={{ animationDelay: `${delay}ms` }} {...press} aria-label="뒷면 카드" />
  }

  // 만능열쇠의 와일드카드와 조커는 숫자·무늬가 없다. 한눈에 다른 카드로 보여야 한다.
  if (isWild(card) || isJoker(card)) {
    classes.push(isWild(card) ? 'card--wild' : 'card--joker')
    return (
      <div
        className={classes.join(' ')}
        style={{ animationDelay: `${delay}ms` }}
        {...press}
        aria-label={isWild(card) ? '와일드카드' : '조커'}
      >
        <span className="card__rank">{isWild(card) ? '★' : '🃏'}</span>
        <span className="card__suit card__suit--word">{isWild(card) ? '만능' : '조커'}</span>
      </div>
    )
  }

  const rank = card[0] as Rank
  const suit = card[1] as Suit
  const label = rankLabel(RANK_VALUE[rank])
  if (RED.includes(suit)) classes.push('card--red')
  // 같은 색끼리도 한 번 더 가른다. 플러시를 셀 때 ♠♣·♥♦ 가 한눈에 섞여 보이지 않게.
  if (suit === 'c') classes.push('card--club')
  if (suit === 'd') classes.push('card--diamond')
  // 「잭」이 준 무늬 없는 J. 무늬가 없다는 것이 한눈에 보여야 플러시 착각을 막는다.
  if (card[1] === NO_SUIT) classes.push('card--nosuit')

  return (
    <div
      className={classes.join(' ')}
      style={{ animationDelay: `${delay}ms` }}
        {...press}
      aria-label={`${label}${suitSymbol(card)}`}
    >
      <span className="card__rank">{label}</span>
      <span className="card__suit">{suitSymbol(card)}</span>
    </div>
  )
}

/** 아직 카드가 놓이지 않은 커뮤니티 자리. 다섯 칸이 처음부터 보여야 남은 라운드가 가늠된다. */
export function CardSlot() {
  return <div className="card card--slot" aria-hidden="true" />
}
