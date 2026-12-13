import { playCasinoSound } from '../casinoSound'
import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import './Slots.css'

type SlotSymbol =
  | 'replay'
  | 'grape'
  | 'seven'
  | 'b'
  | 'cherry'
  | 'bell'
  | 'horse'

type WalletResponse = {
  balance: number
  slotFreeSpins?: number
  slotReplayBet?: number | null
}

type SpinResponse = {
  success: boolean
  gameId: string
  symbols: SlotSymbol[]
  bet: number
  multiplier: number
  payout: number
  netResult: number
  result: string
  balance: number
  freeSpinUsed: boolean
  freeSpinAwarded: boolean
  freeSpinsRemaining: number
  nextFreeSpinBet: number | null
  duplicate: boolean
  error?: string
}

type Props = {
  onBack: () => void
  onBalanceChange: (balance: number) => void
}

const SYMBOLS: Record<SlotSymbol, string> = {
  replay: '🔁',
  grape: '🍇',
  seven: '7️⃣',
  b: '🅱️',
  cherry: '🍒',
  bell: '🔔',
  horse: '🐴',
}

const BET_OPTIONS = [100, 200, 500, 1000]

function getResultLabel(result: string): string {
  const labels: Record<string, string> = {
    big_bonus: '🎉 BIG BONUS!!',
    reg_bonus: '🔥 REG BONUS!',
    grape_bonus: '🍇 GRAPE BONUS!',
    cherry_bonus: '🍒 CHERRY BONUS!',
    bell_bonus: '🔔 BELL BONUS!',
    horse_bonus: '🐴 HORSE BONUS!',
    replay: '🔁 REPLAY! FREE SPIN!',
    miss: 'TRY AGAIN!',
  }

  return labels[result] ?? result
}

export default function Slots({
  onBack,
  onBalanceChange,
}: Props) {
  const [balance, setBalance] = useState<number | null>(null)
  const [bet, setBet] = useState(100)

  const [symbols, setSymbols] = useState<SlotSymbol[]>([
    'cherry',
    'grape',
    'bell',
  ])

  const [spinning, setSpinning] = useState(false)
  const [message, setMessage] = useState('')
  const [lastSpin, setLastSpin] =
    useState<SpinResponse | null>(null)

  // 無料ゲーム情報
  const [freeSpinsRemaining, setFreeSpinsRemaining] = useState(0)
  const [nextFreeSpinBet, setNextFreeSpinBet] =
    useState<number | null>(null)

  const isFreeSpin = freeSpinsRemaining > 0

  // 初期残高・無料ゲーム情報取得
  useEffect(() => {
    let cancelled = false

    async function loadWallet() {
      try {
        const { data, error } = await supabase.auth.getSession()

        if (error || !data.session) {
          throw new Error('ログイン情報を取得できません')
        }

        const response = await fetch('/api/casino/wallet', {
          headers: {
            Authorization: `Bearer ${data.session.access_token}`,
          },
        })

        const result = await response.json() as WalletResponse

        if (!response.ok) {
          throw new Error(
            (result as WalletResponse & { error?: string }).error ||
            '残高取得に失敗しました'
          )
        }

        if (!cancelled) {
          const currentBalance = Number(result.balance)
          const freeCount = Number(result.slotFreeSpins ?? 0)
          const replayBet =
            result.slotReplayBet == null
              ? null
              : Number(result.slotReplayBet)

          setBalance(currentBalance)
          onBalanceChange(currentBalance)

          setFreeSpinsRemaining(freeCount)
          setNextFreeSpinBet(replayBet)

          // 無料ゲームが残っている場合はBET額を復元
          if (freeCount > 0 && replayBet !== null) {
            setBet(replayBet)
          }
        }
      } catch (error) {
        if (!cancelled) {
          setMessage(
            error instanceof Error
              ? error.message
              : '残高を取得できませんでした'
          )
        }
      }
    }

    void loadWallet()

    return () => {
      cancelled = true
    }
  }, [onBalanceChange])

  // スロット抽選
  async function spin() {
    if (spinning || balance === null) {
      return
    }

    const currentBet = isFreeSpin
      ? nextFreeSpinBet
      : bet

    if (currentBet === null) {
      setMessage('無料ゲームのBET情報を取得できません')
      return
    }

    if (!isFreeSpin && balance < currentBet) {
      setMessage('チップが不足しています')
      return
    }

    setSpinning(true)
    playCasinoSound('slotStart')
    setMessage('')
    setLastSpin(null)

    try {
      const { data, error } = await supabase.auth.getSession()

      if (error || !data.session) {
        throw new Error('ログイン情報を取得できません')
      }

      const requestId = crypto.randomUUID()

      const response = await fetch('/api/casino/slots/spin', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({
          bet: currentBet,
          requestId,
        }),
      })

      const result = await response.json() as SpinResponse

      if (!response.ok) {
        throw new Error(result.error || 'スロット処理に失敗しました')
      }

      setSymbols(result.symbols)

      const newBalance = Number(result.balance)

      if (Number(result.netResult) > 0) {
        playCasinoSound('chipWin')
      }

      setBalance(newBalance)
      onBalanceChange(newBalance)

      // 無料ゲーム情報を更新
      const freeCount = Number(result.freeSpinsRemaining ?? 0)
      const replayBet =
        result.nextFreeSpinBet == null
          ? null
          : Number(result.nextFreeSpinBet)

      setFreeSpinsRemaining(freeCount)
      setNextFreeSpinBet(replayBet)

      // 無料ゲームが続く場合はBET額を固定
      if (freeCount > 0 && replayBet !== null) {
        setBet(replayBet)
      }

      setLastSpin(result)
      setMessage(getResultLabel(result.result))

    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'スロット処理に失敗しました'
      )
    } finally {
      setSpinning(false)
    }
  }

  return (
    <main className="slots-page">

      <header className="slots-header">
        <button
          className="slots-back"
          onClick={onBack}
          disabled={spinning}
        >
          ← カジノへ戻る
        </button>

        <h1>LUCKY SLOTS</h1>
        <p>THREE REEL SLOT MACHINE</p>
      </header>

      <section className="slots-balance">
        <span>YOUR CHIP BALANCE</span>

        <strong>
          {balance === null
            ? '---'
            : balance.toLocaleString('ja-JP')}
        </strong>

        <span>CHIPS</span>
      </section>

      {/* 無料ゲーム表示 */}
      {isFreeSpin && (
        <section className="slots-free-spin">
          <strong>🔁 FREE SPIN AVAILABLE!</strong>
          <p>
            次のゲームは無料です。
          </p>
          <p>
            固定BET：{nextFreeSpinBet?.toLocaleString('ja-JP')} CHIPS
          </p>
          <p>
            無料ゲーム残り：{freeSpinsRemaining}回
          </p>
        </section>
      )}

      <section className="slots-machine">

        <div className="slots-machine-title">
          <span>★</span>
          <h2>LUCKY SLOTS</h2>
          <span>★</span>
        </div>

        <div className="slots-reels">
          {symbols.map((symbol, index) => (
            <div
              key={index}
              className={`slots-reel ${spinning ? 'spinning' : ''}`}
              style={{
                animationDelay: `${index * 0.08}s`,
              }}
            >
              <span className="slots-symbol">
                {SYMBOLS[symbol]}
              </span>
            </div>
          ))}
        </div>

        <div className="slots-result-line">
          {message}
        </div>

        <div className="slots-machine-decoration">
          GOOD LUCK!
        </div>

      </section>

      <section className="slots-bet-panel">

        <h2>BET AMOUNT</h2>

        <div className="slots-bet-options">
          {BET_OPTIONS.map(amount => (
            <button
              key={amount}
              className={bet === amount ? 'selected' : ''}
              onClick={() => setBet(amount)}
              disabled={spinning || isFreeSpin}
            >
              {amount.toLocaleString('ja-JP')}
            </button>
          ))}
        </div>

        {isFreeSpin && (
          <p className="slots-note">
            無料ゲーム中はBET額を変更できません
          </p>
        )}

        <button
          className="slots-spin-button"
          onClick={spin}
          disabled={
            spinning ||
            balance === null ||
            (!isFreeSpin && balance < bet)
          }
        >
          {spinning
            ? 'SPINNING...'
            : isFreeSpin
              ? '🔁 FREE SPIN!'
              : 'SPIN!'}
        </button>

        {balance !== null &&
          balance < bet &&
          !isFreeSpin && (
            <p className="slots-error">
              チップが不足しています
            </p>
          )}

        {lastSpin && (
          <div className="slots-payout">
            <h3>{getResultLabel(lastSpin.result)}</h3>

            <div>
              払い戻し：
              <strong>
                {lastSpin.payout.toLocaleString('ja-JP')}
                CHIPS
              </strong>
            </div>

            <div>
              今回の収支：
              <strong className={
                lastSpin.netResult > 0
                  ? 'positive'
                  : lastSpin.netResult < 0
                    ? 'negative'
                    : ''
              }>
                {lastSpin.netResult > 0 ? '+' : ''}
                {lastSpin.netResult.toLocaleString('ja-JP')}
                CHIPS
              </strong>
            </div>

            <p>
              配当倍率：{lastSpin.multiplier}倍
            </p>

            {lastSpin.freeSpinUsed && (
              <p>無料ゲームを使用しました。</p>
            )}

            {lastSpin.freeSpinAwarded && (
              <p>🔁 次のゲームが無料になりました！</p>
            )}
          </div>
        )}

        {!lastSpin && !spinning && (
          <p className="slots-note">
            SPINボタンで3つのリールを回します
          </p>
        )}

      </section>

      <section className="slots-paytable">
        <h2>PAY TABLE</h2>

        <div>
          <span>7️⃣ 7️⃣ 7️⃣ BIG BONUS</span>
          <strong>85倍</strong>
        </div>

        <div>
          <span>7️⃣ 7️⃣ 🅱️ REG BONUS</span>
          <strong>35倍</strong>
        </div>

        <div>
          <span>🍇 🍇 🍇 ブドウ</span>
          <strong>3倍</strong>
        </div>

        <div>
          <span>🍒 ー ー </span>
          <strong>1/2倍 CHIPS</strong>
        </div>

        <div>
          <span>🔔 🔔 🔔 ベル</span>
          <strong>15倍</strong>
        </div>

        <div>
          <span>🐴 🐴 🐴 ウマ</span>
          <strong>8倍</strong>
        </div>

        <div>
          <span>🔁 🔁 🔁 リプレイ</span>
          <strong>次の1ゲーム無料</strong>
        </div>

      </section>

      <footer className="slots-footer">
        このゲームは換金できない仮想チップを使用します。
      </footer>

    </main>
  )
}