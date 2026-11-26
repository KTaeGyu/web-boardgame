import { useLayoutEffect, useState } from 'react'

/**
 * 판(테이블과 둘러앉은 자리)을 기준 크기로 짜 두고 화면 칸에 맞춰 `zoom` 한다.
 * transform 이 아니라 zoom 이라 글자가 흐려지지 않고, 클릭 자리·fixed 창도 어긋나지 않는다.
 * 칸이 세로로 길면 세로 판으로 바꾼다 — 줄이는 것이 아니라 자리를 다시 놓는다.
 */
export const STAGE = {
  wide: { width: 1000, height: 600 },
  tall: { width: 600, height: 800 },
} as const

export type StageShape = keyof typeof STAGE

export function useStage() {
  // 판은 상태가 온 뒤에야 그려진다. 붙는 순간을 알아야 재기 시작할 수 있어 콜백 ref 로 받는다.
  const [box, ref] = useState<HTMLDivElement | null>(null)
  const [fit, setFit] = useState<{ shape: StageShape; zoom: number }>({ shape: 'wide', zoom: 1 })

  useLayoutEffect(() => {
    if (!box) return
    const measure = () => {
      const { width, height } = box.getBoundingClientRect()
      if (width === 0 || height === 0) return
      // 두 판 중 칸에 더 크게 들어가는 쪽을 고른다.
      const fitOf = (shape: StageShape) => Math.min(width / STAGE[shape].width, height / STAGE[shape].height)
      const shape: StageShape = fitOf('tall') > fitOf('wide') ? 'tall' : 'wide'
      const zoom = Math.max(0.3, Math.min(1.6, fitOf(shape)))
      setFit((old) => (old.shape === shape && Math.abs(old.zoom - zoom) < 0.005 ? old : { shape, zoom }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [box])

  return { ref, ...fit }
}

/**
 * 남의 자리를 판 둘레에 놓는다. 나는 늘 아래 가운데(판 밖 내 자리)라 아래쪽 호는 비운다.
 * 각도는 화면 좌표(0° = 오른쪽, 90° = 아래).
 */
export function seatSpots(count: number, shape: StageShape): { left: number; top: number }[] {
  const { width, height } = STAGE[shape]
  // 붐비면(남이 6명 이상) 호를 아래로 더 내려 넓게 쓴다.
  const crowded = count >= 6
  const ring =
    shape === 'wide'
      ? crowded
        ? { cx: width / 2, cy: height * 0.52, rx: width * 0.44, ry: height * 0.43, from: 150, to: 390 }
        : { cx: width / 2, cy: height * 0.55, rx: width * 0.42, ry: height * 0.43, from: 160, to: 380 }
      : { cx: width / 2, cy: height * 0.53, rx: width * 0.41, ry: height * 0.42, from: 160, to: 380 }
  const span = ring.to - ring.from
  return Array.from({ length: count }, (_, index) => {
    const angle = ((ring.from + (span * (index + 0.5)) / count) * Math.PI) / 180
    return { left: ring.cx + ring.rx * Math.cos(angle), top: ring.cy + ring.ry * Math.sin(angle) }
  })
}
