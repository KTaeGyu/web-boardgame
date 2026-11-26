/**
 * 오른쪽 위의 음소거 단추와 ⚙ 설정 창.
 *
 * 음소거는 판 도중에도 한 번에 눌려야 해서 창 밖에 따로 선다. 나머지(크기·곡·테마·
 * 화면 크기·게임 설정)는 가끔 만지는 것이라 가운데 창 하나에 모았다.
 */

import { useCallback, useState } from 'react'

import { TRACKS, useAudio } from '../lib/audio.ts'
import { useBackClose } from '../lib/back.ts'
import { DENSITIES, useDensity } from '../lib/density.ts'
import { usePrefs } from '../lib/prefs.ts'
import { sfx } from '../lib/sfx.ts'
import { useTheme } from '../lib/theme.ts'
import { useEscape } from '../lib/useEscape.ts'
import { useScrollLock } from '../lib/useScrollLock.ts'

function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="17"
      height="17"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" />
      {muted ? (
        <path d="M16.5 9.2l4 5.6M20.5 9.2l-4 5.6" />
      ) : (
        <>
          <path d="M15.8 9.4a3.4 3.4 0 0 1 0 5.2" />
          <path d="M18.6 7.2a6.8 6.8 0 0 1 0 9.6" />
        </>
      )}
    </svg>
  )
}

/** 누르면 바로 꺼지고 켜진다. 그림은 지금 상태다. */
export function MuteButton() {
  const [audio, set] = useAudio()
  return (
    <button
      type="button"
      className="tool-btn"
      onClick={() => {
        set({ muted: !audio.muted })
        if (audio.muted) setTimeout(() => sfx('take'), 0)
      }}
      aria-pressed={audio.muted}
      aria-label={audio.muted ? '소리 켜기' : '소리 끄기'}
      title={audio.muted ? '소리 켜기' : '소리 끄기'}
    >
      <SpeakerIcon muted={audio.muted} />
    </button>
  )
}

export function SettingsButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="tool-btn"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label="설정"
        title="설정"
      >
        <svg
          viewBox="0 0 24 24"
          width="17"
          height="17"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="3.1" />
          <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7" />
        </svg>
      </button>
      {open && <SettingsModal onClose={() => setOpen(false)} />}
    </>
  )
}

function SettingsModal({ onClose }: { onClose: () => void }) {
  const close = useCallback(() => onClose(), [onClose])
  useBackClose(close)
  useEscape(true, close)
  useScrollLock()

  const [audio, setAudio] = useAudio()
  const { theme, toggle: toggleTheme } = useTheme()
  const { density, set: setDensity } = useDensity()
  const [prefs, setPrefs] = usePrefs()
  const preview = () => sfx('take')

  return (
    <div
      className="modal-backdrop modal-backdrop--center"
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div className="modal modal--center settings" role="dialog" aria-modal="true" aria-label="설정">
        <button type="button" className="modal__close" onClick={close} aria-label="닫기">
          ×
        </button>
        <h2 className="modal__title">설정</h2>

        <section className="settings__group">
          <h3 className="settings__heading">소리</h3>
          <button
            type="button"
            className={`sound__mute ${audio.muted ? 'sound__mute--on' : ''}`}
            onClick={() => {
              setAudio({ muted: !audio.muted })
              if (audio.muted) setTimeout(preview, 0)
            }}
          >
            {audio.muted ? '소리 켜기' : '소리 끄기'}
          </button>
          <Slider
            label="효과음"
            value={audio.sfx}
            dim={audio.muted}
            onChange={(value) => setAudio({ sfx: value })}
            onSettle={preview}
          />
          <Slider label="배경음악" value={audio.music} dim={audio.muted} onChange={(music) => setAudio({ music })} />
          <div className={`sound__tracks ${audio.muted ? 'sound__tracks--dim' : ''}`}>
            {TRACKS.map((track) => (
              <button
                key={track.id}
                type="button"
                className={`sound__track ${audio.track === track.id ? 'sound__track--on' : ''}`}
                onClick={() => setAudio({ track: track.id })}
                aria-pressed={audio.track === track.id}
              >
                {track.label}
              </button>
            ))}
          </div>
        </section>

        <section className="settings__group">
          <h3 className="settings__heading">화면</h3>
          <div className="settings__row">
            <span className="settings__label">화면 크기</span>
            <div className="settings__choices">
              {DENSITIES.map((one) => (
                <button
                  key={one.id}
                  type="button"
                  className={`sound__track ${density === one.id ? 'sound__track--on' : ''}`}
                  onClick={() => setDensity(one.id)}
                  aria-pressed={density === one.id}
                >
                  {one.label}
                </button>
              ))}
            </div>
          </div>
          <div className="settings__row">
            <span className="settings__label">테마</span>
            <div className="settings__choices">
              {(['dark', 'light'] as const).map((one) => (
                <button
                  key={one}
                  type="button"
                  className={`sound__track ${theme === one ? 'sound__track--on' : ''}`}
                  onClick={() => theme !== one && toggleTheme()}
                  aria-pressed={theme === one}
                >
                  {one === 'dark' ? '어둡게' : '밝게'}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="settings__group">
          <h3 className="settings__heading">게임</h3>
          <label className="check">
            <input
              type="checkbox"
              checked={prefs.autoReveal}
              onChange={(event) => setPrefs({ autoReveal: event.target.checked })}
            />
            <span>결과 공개 때 내 차례가 오면 자동으로 카드 열기</span>
          </label>
        </section>
      </div>
    </div>
  )
}

interface SliderProps {
  label: string
  value: number
  /** 음소거 중에는 값이 있어도 소리가 안 난다. 흐리게 두어 그 사실을 보인다. */
  dim: boolean
  onChange: (value: number) => void
  onSettle?: () => void
}

function Slider({ label, value, dim, onChange, onSettle }: SliderProps) {
  const percent = Math.round(value * 100)
  return (
    <label className={`sound__row ${dim ? 'sound__row--dim' : ''}`}>
      <span className="sound__label">
        {label}
        <span className="sound__value">{percent}%</span>
      </span>
      <input
        type="range"
        className="sound__range"
        min={0}
        max={100}
        value={percent}
        onChange={(event) => onChange(Number(event.target.value) / 100)}
        onPointerUp={onSettle}
        onKeyUp={onSettle}
        aria-label={`${label} 크기`}
      />
    </label>
  )
}
