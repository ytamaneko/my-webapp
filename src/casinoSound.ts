export type CasinoSound =
  | 'slotStart'
  | 'betConfirm'
  | 'chipWin'
  | 'pokerJoin'
  | 'pokerLeave'
  | 'yourTurn'

type SoundNote = {
  frequency: number
  delay: number
  duration: number
}

const STORAGE_KEY = 'casino-sound-enabled'

const patterns: Record<CasinoSound, SoundNote[]> = {
  slotStart: [
    { frequency: 330, delay: 0, duration: 0.09 },
    { frequency: 440, delay: 0.08, duration: 0.09 },
    { frequency: 550, delay: 0.16, duration: 0.12 },
  ],
  betConfirm: [
    { frequency: 660, delay: 0, duration: 0.12 },
    { frequency: 880, delay: 0.13, duration: 0.18 },
  ],
  chipWin: [
    { frequency: 523, delay: 0, duration: 0.16 },
    { frequency: 659, delay: 0.13, duration: 0.16 },
    { frequency: 784, delay: 0.26, duration: 0.16 },
    { frequency: 1047, delay: 0.39, duration: 0.28 },
  ],
  pokerJoin: [
    { frequency: 659, delay: 0, duration: 0.13 },
    { frequency: 880, delay: 0.14, duration: 0.2 },
  ],
  pokerLeave: [
    { frequency: 440, delay: 0, duration: 0.15 },
    { frequency: 330, delay: 0.15, duration: 0.2 },
  ],
  yourTurn: [
    { frequency: 784, delay: 0, duration: 0.13 },
    { frequency: 988, delay: 0.15, duration: 0.13 },
    { frequency: 1175, delay: 0.3, duration: 0.22 },
  ],
}

let audioContext: AudioContext | null = null

export function unlockCasinoAudio(): void {
  if (
    typeof window === 'undefined' ||
    !window.AudioContext
  ) {
    return
  }

  try {
    audioContext ??= new AudioContext()

    if (audioContext.state === 'suspended') {
      void audioContext.resume().catch(() => {})
    }
  } catch (error) {
    console.warn('音声を有効にできませんでした', error)
  }
}

export function getCasinoSoundEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

export function setCasinoSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(enabled))
  } catch {
    // 保存できない環境では現在のページ内だけで動作します
  }
}

export function playCasinoSound(type: CasinoSound): void {
  if (
    typeof window === 'undefined' ||
    !getCasinoSoundEnabled() ||
    !window.AudioContext
  ) {
    return
  }

  try {
    audioContext ??= new AudioContext()
    const context = audioContext

    if (context.state === 'suspended') {
      void context.resume().catch(() => {})
    }

    const now = context.currentTime

    for (const note of patterns[type]) {
      const oscillator = context.createOscillator()
      const gain = context.createGain()

      const start = now + note.delay
      const end = start + note.duration

      oscillator.type = 'triangle'
      oscillator.frequency.setValueAtTime(note.frequency, start)

      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.10, start + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, end)

      oscillator.connect(gain)
      gain.connect(context.destination)

      oscillator.start(start)
      oscillator.stop(end)
    }
  } catch (error) {
    console.warn('効果音を再生できませんでした', error)
  }
}