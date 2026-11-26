/**
 * 도전자 카드와 해결사 카드.
 *
 * 원작 룰북의 challenge / specialist 20장. 효과 전문은 `docs/도전자-해결사-카드.md` 가 정본이고,
 * 여기에는 화면에 보일 문구와 「지금 규칙이 붙어 있는가」만 둔다.
 *
 * ready 가 false 인 카드는 더미에 넣지 않는다. 뽑히기만 하고 아무 일도 하지 않으면
 * 규칙이 조용히 사라지는 셈이라, 차라리 나오지 않는 편이 낫다.
 */

export const CHALLENGE_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] as const
export type ChallengeId = (typeof CHALLENGE_IDS)[number]

export const SPECIALIST_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const
export type SpecialistId = (typeof SPECIALIST_IDS)[number]

export interface ExtraCard {
  id: number
  name: string
  /** 화면에 그대로 띄우는 한 줄 설명. */
  text: string
  ready: boolean
}

export const CHALLENGES: Record<ChallengeId, ExtraCard> = {
  1: {
    id: 1,
    name: '빠른 접근',
    text: '1라운드를 건너뜁니다. 카드를 받자마자 커뮤니티 카드 3장이 열립니다.',
    ready: true,
  },
  2: {
    id: 2,
    name: '소음 감지기',
    text: '1·2·3라운드의 1번 토큰은 한 번 가져가면 아무도 뺏을 수 없습니다.',
    ready: true,
  },
  3: {
    id: 3,
    name: '동작 감지기',
    text: '2라운드에 열린 카드에 J·Q·K가 있으면, 1라운드에서 1번 토큰을 가졌던 사람이 카드를 새로 받습니다.',
    ready: true,
  },
  4: {
    id: 4,
    name: '망막 스캔',
    text: '가장 높은 토큰을 가진 사람이 공개하기 전에, 나머지가 그 사람의 카드 숫자 하나를 맞혀야 합니다.',
    ready: true,
  },
  5: {
    id: 5,
    name: '급한 도주',
    text: '3라운드를 건너뜁니다. 네 번째 카드만 열리고 곧바로 마지막 라운드로 갑니다.',
    ready: true,
  },
  6: {
    id: 6,
    name: '환기구',
    text: '1·2·3라운드의 가장 큰 번호 토큰은 한 번 가져가면 아무도 뺏을 수 없습니다.',
    ready: true,
  },
  7: {
    id: 7,
    name: '레이저 감지선',
    text: '2라운드에 열린 카드에 J·Q·K가 하나도 없으면, 1라운드에서 가장 큰 토큰을 가졌던 사람이 카드를 새로 받습니다.',
    ready: true,
  },
  8: {
    id: 8,
    name: '정전',
    text: '라운드가 넘어갈 때마다 지난 토큰이 치워집니다. 이력이 남지 않습니다.',
    ready: true,
  },
  9: {
    id: 9,
    name: '지문 스캔',
    text: '가장 높은 토큰을 가진 사람이 공개하기 전에, 나머지가 그 사람의 족보를 맞혀야 합니다.',
    ready: true,
  },
  10: {
    id: 10,
    name: '보안 카메라',
    // 포커 방식마다 기본 장수가 달라서 「3장」이라고 못박지 않는다(텍사스 2→3, 오마하 4→5).
    text: '카드를 한 장 더 받습니다. 고를 수 있는 폭이 그만큼 넓어집니다.',
    ready: true,
  },
  /*
   * 11~17 은 원작 카드가 아니다 — 디럭스 공식 규칙서에도 도전자는 1~10 뿐이고, 팬메이드로
   * 보이는 카드를 사용자가 넣기로 했다(2026-11-26). 효과 전문은 `docs/도전자-해결사-카드.md`.
   */
  11: {
    id: 11,
    name: '역주행',
    text: '공용 카드가 거꾸로 열립니다. 2라운드에 1장, 3라운드에 1장, 4라운드에 3장.',
    ready: true,
  },
  12: { id: 12, name: '불청객', text: '3라운드에 공용 카드가 1장 더 열립니다.', ready: true },
  13: {
    id: 13,
    name: '잔금',
    text: '카드를 한 장 덜 받고, 나머지 한 장은 2라운드에 받습니다.',
    ready: true,
  },
  14: {
    id: 14,
    name: '만능열쇠',
    text: '덱에 와일드카드 1장이 섞입니다. 와일드카드는 늘 만들 수 있는 가장 높은 족보로 쓰입니다.',
    ready: true,
  },
  15: {
    id: 15,
    name: '통신두절',
    text: '3라운드에 가장 큰 토큰을 가졌던 사람은 4라운드에 말도 행동도 못 합니다. 그 사람의 토큰은 나머지가 정해 줍니다.',
    ready: true,
  },
  16: {
    id: 16,
    name: '조커',
    text: '덱에 조커 2장이 섞입니다. 내 카드로 오면 2장을 뽑아 1장을 고르고, 공용으로 나오면 그 자리에 2장이 겹쳐 놓여 각자 유리한 1장을 씁니다.',
    ready: true,
  },
  17: {
    id: 17,
    name: '불청객2',
    text: '4라운드에 공용 카드가 1장 더 열립니다. (역주행과 함께면 2라운드에)',
    ready: true,
  },
}

export const SPECIALISTS: Record<SpecialistId, ExtraCard> = {
  1: { id: 1, name: '정보원', text: '한 명이 다른 한 명에게 자기 카드 한 장을 보여줍니다.', ready: true },
  2: { id: 2, name: '도주 운전사', text: '한 명이 지금 자기 족보 이름만 모두에게 알립니다.', ready: true },
  3: {
    id: 3,
    name: '투자자',
    text: '카드를 받자마자, 각자 가진 그림카드(J·Q·K) 수가 모두에게 공개됩니다.',
    ready: true,
  },
  4: { id: 4, name: '두뇌', text: '숫자 하나를 정하고, 한 명이 그 숫자를 몇 장 가졌는지 알립니다.', ready: true },
  5: { id: 5, name: '해커', text: '한 명이 카드를 한 장 더 받고 한 장을 버립니다.', ready: true },
  6: { id: 6, name: '조율가', text: '각자 카드 한 장을 골라 동시에 왼쪽 사람에게 넘깁니다.', ready: true },
  7: {
    id: 7,
    name: '잭',
    text: '한 명이 무늬 없는 J 카드를 받고 자기 카드 한 장을 버립니다. 플러시에는 쓸 수 없습니다.',
    ready: true,
  },
  8: {
    id: 8,
    name: '계산가',
    text: '카드를 받자마자, 각자 받은 카드의 합이 모두에게 공개됩니다. (J·Q·K는 10, A는 11)',
    ready: true,
  },
  9: { id: 9, name: '사기꾼', text: '모두 카드를 본 뒤, 전원의 카드를 섞어 다시 나눕니다.', ready: true },
  10: { id: 10, name: '근육', text: '한 명은 같은 족보끼리는 무조건 이깁니다.', ready: true },
}

/**
 * 해결사를 쓰려면 무엇을 더 골라야 하는가.
 *
 * 카드를 누른 사람이 곧 쓰는 사람이다. 그 위에 대상·숫자·내 카드가 더 필요할 수 있고,
 * 화면은 이 표를 보고 무엇을 물을지 정한다.
 */
export interface SpecialistNeeds {
  /** 다른 사람을 골라야 하는가. */
  target: boolean
  /** 숫자를 골라야 하는가. */
  value: boolean
  /** 내 카드 중 하나를 골라야 하는가. */
  ownCard: boolean
}

const NOTHING: SpecialistNeeds = { target: false, value: false, ownCard: false }

export const SPECIALIST_NEEDS: Record<SpecialistId, SpecialistNeeds> = {
  1: { target: true, value: false, ownCard: true },
  2: NOTHING,
  3: NOTHING,
  4: { target: true, value: true, ownCard: false },
  5: NOTHING,
  6: NOTHING,
  7: NOTHING,
  8: NOTHING,
  9: NOTHING,
  10: NOTHING,
}

/**
 * 카드를 받자마자 저절로 시작해서, 「누가 쓸지」를 고를 것이 없는 해결사.
 * 3·8 은 그 자리에서 끝나고, 6·9 는 전원이 한 번씩 움직여야 끝난다.
 */
export const AUTOMATIC_SPECIALISTS: SpecialistId[] = [3, 6, 8, 9]

/** 딜 직후 다 같이 한 번씩 움직여야 하는 해결사. */
export const SETUP_SPECIALISTS: Record<number, 'pass' | 'memorize'> = { 6: 'pass', 9: 'memorize' }

/** 더미에 넣을 카드. 규칙이 붙지 않은 카드는 뽑히지 않는다. */
export const READY_CHALLENGES = CHALLENGE_IDS.filter((id) => CHALLENGES[id].ready)
export const READY_SPECIALISTS = SPECIALIST_IDS.filter((id) => SPECIALISTS[id].ready)

/** 프로·마스터 시프 모드에서는 「빠른 접근」을 쓰지 않는다. */
export const QUICK_ACCESS: ChallengeId = 1

/** 「처음 선언」을 보고 치는 감지기들. 빠른 접근과 함께 걸리면 그 「처음」이 밀린다. */
export const SENSORS: ChallengeId[] = [3, 7]

/**
 * 한 판에 함께 걸 수 없는 짝.
 *
 * 「빠른 접근」은 1라운드를 통째로 건너뛴다. 감지기(동작·레이저)는 처음 선언을 보고
 * 치는데, 건너뛴 판에서는 그 처음이 2라운드가 된다 — 카드를 두 번 집은 뒤에야 감지가
 * 오는 셈이라, 규칙대로 돌아도 고장으로 읽힌다. 그래서 같이 고르지 못하게 막는다.
 *
 * 프로·마스터 시프는 애초에 빠른 접근을 더미에서 뺐다. 고급은 한 판에 한 장이라
 * 겹칠 일이 없다. 겹칠 수 있는 것은 「직접 고르기」뿐이다.
 */
const CONFLICTS: readonly (readonly [ChallengeId, ChallengeId])[] = [
  [QUICK_ACCESS, 3],
  [QUICK_ACCESS, 7],
  // 역주행은 2라운드에 1장만 연다 — 감지기가 보는 「2라운드 카드」가 뜻을 잃는다.
  [11, 3],
  [11, 7],
  // 급한 도주는 3라운드 토큰을 없앤다 — 통신두절이 고를 사람이 없다.
  [5, 15],
]

export function conflictsWith(challenge: ChallengeId): ChallengeId[] {
  return CONFLICTS.flatMap(([a, b]) => (a === challenge ? [b] : b === challenge ? [a] : []))
}

/**
 * 공용이 한 줄(텍사스·오마하)일 때만 뜻이 서는 카드. 격자·원·자리 사이에 까는 방식은
 * 자리마다 뜻이 있어 장수를 바꾸거나 겹쳐 놓을 수 없다.
 */
export const ROW_ONLY_CHALLENGES: readonly ChallengeId[] = [11, 12, 16, 17]

/** 이 카드를 지금 고른 것들 위에 얹을 수 있는가. */
export function canPick(challenge: ChallengeId, picked: readonly ChallengeId[]): boolean {
  return !conflictsWith(challenge).some((other) => picked.includes(other))
}
