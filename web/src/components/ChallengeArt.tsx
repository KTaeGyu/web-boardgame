/**
 * 도전자 카드의 픽셀 그림. 원작 그림은 쓰지 않는다 — 카드 뜻에 맞춰 12×12 로 새로 그렸다.
 *
 * 한 줄이 한 행, 글자 하나가 한 칸이다. 글자 → 색은 PALETTE, `.` 은 빈칸.
 */

import type { ChallengeId } from '@the-gang/shared'

const PALETTE: Record<string, string> = {
  k: '#1b1b22',
  r: '#d23b3b',
  o: '#f08a24',
  y: '#f2c94c',
  g: '#3aa65b',
  b: '#3b6fd8',
  c: '#6fd3f0',
  w: '#f4f1e8',
  s: '#9aa0a8',
  d: '#4a4f58',
  p: '#8a4fd0',
  n: '#a0622d',
}

const ART: Record<ChallengeId, readonly string[]> = {
  // 빠른 접근 — 번개
  1: [
    '......kkkk..',
    '.....kyyyk..',
    '....kyyyk...',
    '...kyyyk....',
    '..kyyyykkk..',
    '.kyyyyyyyk..',
    '.kkkkyyyk...',
    '....kyyk....',
    '...kyyk.....',
    '...kyk......',
    '..kyk.......',
    '..kk........',
  ],
  // 소음 감지기 — 스피커와 소리
  2: [
    '............',
    '.....kk..b..',
    '....kwk...b.',
    '.kkkwwk.b..b',
    '.kwwwwk..b.b',
    '.kwwwwk..b.b',
    '.kwwwwk..b.b',
    '.kkkwwk.b..b',
    '....kwk...b.',
    '.....kk..b..',
    '............',
    '............',
  ],
  // 동작 감지기 — 돔 센서
  3: [
    '............',
    '.r........r.',
    'r..kkkkkk..r',
    'r.kwwwwwwk.r',
    '.rkwwrrwwkr.',
    '..kwwrrwwk..',
    '..kwwwwwwk..',
    '..kkkkkkkk..',
    '....kssk....',
    '....kssk....',
    '...kkkkkk...',
    '............',
  ],
  // 망막 스캔 — 눈과 스캔선
  4: [
    '............',
    '............',
    '...kkkkkk...',
    '..kwwwwwwk..',
    '.kwwbbbbwwk.',
    'kwwbbkkbbwwk',
    'rrrrrrrrrrrr',
    'kwwbbkkbbwwk',
    '.kwwbbbbwwk.',
    '..kwwwwwwk..',
    '...kkkkkk...',
    '............',
  ],
  // 급한 도주 — 도주 차량
  5: [
    '............',
    '............',
    '....kkkk....',
    '...kcrrck...',
    '..kcrrrrck..',
    '.krrrrrrrrk.',
    'krrrrrrrrrrk',
    'kyrrrrrrrryk',
    'kkkkkkkkkkkk',
    '.kdk....kdk.',
    '.kkk....kkk.',
    '............',
  ],
  // 환기구 — 철망
  6: [
    '............',
    'kkkkkkkkkkkk',
    'kssssssssssk',
    'kddddddddddk',
    'kssssssssssk',
    'kddddddddddk',
    'kssssssssssk',
    'kddddddddddk',
    'kssssssssssk',
    'kddddddddddk',
    'kssssssssssk',
    'kkkkkkkkkkkk',
  ],
  // 레이저 감지선 — 엇갈린 붉은 선
  7: [
    'r..........r',
    '.r........r.',
    '..r......r..',
    '...r....r...',
    '....r..r....',
    'oooooroooooo',
    '.....rr.....',
    '....r..r....',
    '...r....r...',
    '..r......r..',
    '.r........r.',
    'r..........r',
  ],
  // 정전 — 꺼진 전구
  8: [
    '....kkkk....',
    '...kssssk...',
    '..ksddddsk..',
    '..ksddddsk..',
    '..ksddddsk..',
    '...ksddsk...',
    '....kssk....',
    '....kddk....',
    '....kssk....',
    '....kddk....',
    '.....kk.....',
    '............',
  ],
  // 지문 스캔 — 지문 고리
  9: [
    '....bbbb....',
    '..bb....bb..',
    '.b..bbbb..b.',
    '.b.b....b.b.',
    'b.b..bb..b.b',
    'b.b.b..b.b.b',
    'b.b.b..b.b.b',
    'b.b.b.b..b.b',
    '.b.b..b.b.b.',
    '.b..b.b.b...',
    '..b...b.b...',
    '......b.....',
  ],
  // 보안 카메라 — CCTV
  10: [
    '............',
    'kkkkkkkk....',
    'ksrssssskk..',
    'ksssssssscck',
    'ksssssssscck',
    'kkkkkkkkkk..',
    '....kk......',
    '....kk......',
    '..kkkkkk....',
    '..kddddk....',
    '..kkkkkk....',
    '............',
  ],
  // 역주행 — 엇갈린 화살표
  11: [
    '......k.....',
    '......kok...',
    'kkkkkkkoook.',
    'kooooooooook',
    'kkkkkkkoook.',
    '......kok...',
    '.....k......',
    '...kok......',
    '.koookkkkkkk',
    'kooooooooook',
    '.koookkkkkkk',
    '...kok......',
  ],
  // 불청객 — 복면
  12: [
    '....kkkk....',
    '..kkddddkk..',
    '.kddddddddk.',
    '.kddddddddk.',
    'kkkkkkkkkkkk',
    'kwwkkkkkkwwk',
    'kddddddddddk',
    '.kddddddddk.',
    '.kddrrrrddk.',
    '..kddddddk..',
    '...kkkkkk...',
    '............',
  ],
  // 잔금 — 돈다발
  13: [
    '............',
    '............',
    '.kkkkkkkkkk.',
    '.kggggggggk.',
    'kkkkkkkkkkkk',
    'kggggwwggggk',
    'kgggwggwgggk',
    'kggggwwggggk',
    'kggggggggggk',
    'kkkkkkkkkkkk',
    '............',
    '............',
  ],
  // 만능열쇠 — 열쇠
  14: [
    '............',
    '............',
    '.kkkk.......',
    'kyyyyk......',
    'kykkyk......',
    'kyk.kykkkkkk',
    'kykkyyyyyyyk',
    'kyyyykkkykyk',
    '.kkkk...kkkk',
    '............',
    '............',
    '............',
  ],
  // 통신두절 — 끊긴 무전기
  15: [
    '........k...',
    '.......k....',
    '......k.....',
    'kkkkkkkkkkkk',
    'kssssssssssk',
    'ksddssrsrssk',
    'ksddsssrsssk',
    'ksddssrsrssk',
    'kssssssssssk',
    'kkkkkkkkkkkk',
    '............',
    '............',
  ],
  // 조커 — 광대
  16: [
    'y..........y',
    'kk........kk',
    '.krk....kpk.',
    '.krrk..kppk.',
    '..krrkkppk..',
    '..krrrpppk..',
    '.kkkkkkkkkk.',
    '.kwwwwwwwwk.',
    '.kwkwwwwkwk.',
    '.kwwwrrwwwk.',
    '..kwwwwwwk..',
    '...kkkkkk...',
  ],
  // 불청객2 — 벽을 뚫고 들어온 복면
  17: [
    'kkkkkkkkkkkk',
    'knnknnnknnnk',
    'kkkkkkkkkkkk',
    'knnnkddknnnk',
    'kkkkddddkkkk',
    'knnkwddwknnk',
    'kkkkddddkkkk',
    'knnnkddknnnk',
    'kkkkkkkkkkkk',
    'knnnknnnknnk',
    'kkkkkkkkkkkk',
    '............',
  ],
}

export function ChallengeArt({ id, className = '' }: { id: number; className?: string }) {
  const rows = ART[id as ChallengeId]
  if (!rows) return null
  return (
    <svg
      className={`pixel-art ${className}`}
      viewBox="0 0 12 12"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {rows.flatMap((row, y) =>
        [...row].map((cell, x) =>
          cell === '.' ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={PALETTE[cell]} />,
        ),
      )}
    </svg>
  )
}

