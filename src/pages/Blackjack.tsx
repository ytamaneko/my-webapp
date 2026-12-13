import {
  playCasinoSound,
  unlockCasinoAudio,
} from '../casinoSound'
import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import './Blackjack.css'


type Card = {
  rank: string
  suit: string
}

type GameState = {
  gameId: string
  bet: number
  status: 'active' | 'settled'
  result: string | null
  payout: number
  playerCards: Card[]
  playerScore: number
  dealerCards: Card[]
  dealerHoleCardHidden: boolean
}

type Props = {
  onBack: () => void
  onBalanceChange: (balance: number) => void
}

type ApiResponse = {
  success?: boolean
  error?: string
  balance?: number
  current?: GameState | null
} & Partial<GameState>

async function blackjackApi<T>(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown
): Promise<T> {
  const { data, error } = await supabase.auth.getSession()

  if (error || !data.session) {
    throw new Error('ログイン情報を取得できません')
  }

  const response = await fetch(path, {
    method,
    headers: {
      Authorization: `Bearer ${data.session.access_token}`,
      ...(body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {}),
    },
    ...(body !== undefined
      ? { body: JSON.stringify(body) }
      : {}),
  })

  const result = await response.json() as T & {
    error?: string
  }

  if (!response.ok) {
    throw new Error(result.error || `HTTP ${response.status}`)
  }

  return result
}

function getSuitSymbol(suit: string): string {
  const symbols: Record<string, string> = {
    hearts: '♥',
    diamonds: '♦',
    clubs: '♣',
    spades: '♠',
  }

  return symbols[suit] ?? suit
}

function isRedSuit(suit: string): boolean {
  return suit === 'hearts' || suit === 'diamonds'
}

function getResultLabel(result: string | null): string {
  const labels: Record<string, string> = {
    blackjack: 'ブラックジャック！',
    player_win: 'あなたの勝ち！',
    dealer_bust: 'ディーラーバースト！あなたの勝ち！',
    dealer_win: 'ディーラーの勝ち',
    player_bust: 'バースト！あなたの負け',
    dealer_blackjack: 'ディーラーのブラックジャック',
    push: '引き分け！チップを返却しました',
  }

  return result ? labels[result] ?? result : ''
}

function PlayingCard({ card }: { card: Card }) {
  const symbol = getSuitSymbol(card.suit)

  return (
    <div className={`bj-card ${isRedSuit(card.suit) ? 'red' : ''}`}>
      <span className="bj-card-rank">{card.rank}</span>
      <span className="bj-card-symbol">{symbol}</span>
    </div>
  )
}

function HiddenCard() {
  return (
    <div className="bj-card bj-card-back">
      <span>★</span>
    </div>
  )
}

export default function Blackjack({
  onBack,
  onBalanceChange,
}: Props) {
  const [balance, setBalance] = useState<number | null>(null)
  const [bet, setBet] = useState(100)
  const [game, setGame] = useState<GameState | null>(null)
  const [busy, setBusy] = useState(true)
  const [message, setMessage] = useState('')

  // 残高と進行中のゲームを取得
  useEffect(() => {
    let active = true

    async function initialize() {
      setBusy(true)

      try {
        const wallet = await blackjackApi<{
          balance: number
        }>('/api/casino/wallet')

        if (!active) return

        setBalance(wallet.balance)
        onBalanceChange(wallet.balance)

        const response = await blackjackApi<{
          current: GameState | null
        }>('/api/casino/blackjack/current')

        if (!active) return

        setGame(response.current)

        if (response.current) {
          setMessage('進行中のゲームを再開しました')
        }
      } catch (error) {
        if (!active) return

        setMessage(
          error instanceof Error
            ? error.message
            : 'ゲーム情報を取得できませんでした'
        )
      } finally {
        if (active) setBusy(false)
      }
    }

    void initialize()

    return () => {
      active = false
    }
  }, [onBalanceChange])

  function updateBalance(value: number | undefined) {
    if (typeof value !== 'number') return

    setBalance(value)
    onBalanceChange(value)
  }

  // ゲーム開始
  async function startGame() {
    unlockCasinoAudio()
    setBusy(true)
    setMessage('')

    try {
      const result = await blackjackApi<ApiResponse>(
        '/api/casino/blackjack/start',
        'POST',
        { bet }
      )

      updateBalance(result.balance)

      setGame({
        gameId: result.gameId!,
        bet: result.bet!,
        status: result.status!,
        result: result.result ?? null,
        payout: result.payout ?? 0,
        playerCards: result.playerCards!,
        playerScore: result.playerScore!,
        dealerCards: result.dealerCards!,
        dealerHoleCardHidden: result.dealerHoleCardHidden!,
      })

      if (result.status === 'settled') {
        setMessage(getResultLabel(result.result ?? null))
      } else {
        setMessage('ゲーム開始！あなたの番です')
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'ゲームを開始できませんでした'
      )
    } finally {
      setBusy(false)
    }
  }

  // HIT・STAND・DOUBLE
  async function performAction(
    action: 'hit' | 'stand' | 'double'
  ) {
    const previousBalance = balance
    if (!game) return

    setBusy(true)
    setMessage('')

    try {
      const result = await blackjackApi<ApiResponse>(
        '/api/casino/blackjack/action',
        'POST',
        {
          gameId: game.gameId,
          action,
        }
      )

      updateBalance(result.balance)

      playCasinoSound('betConfirm')

      if (
        typeof result.balance === 'number' &&
        balance !== null &&
        result.balance > balance
      ) {
        playCasinoSound('chipWin')
      }
      if (
        result.status === 'settled' &&
        typeof result.balance === 'number' &&
        previousBalance !== null &&
        result.balance > previousBalance
      ) {
        playCasinoSound('chipWin')
      }
      playCasinoSound('betConfirm')

      if (
        typeof result.balance === 'number' &&
        previousBalance !== null &&
        result.balance > previousBalance
      ) {
        playCasinoSound('chipWin')
      }

      setGame({
        gameId: result.gameId!,
        bet: result.bet!,
        status: result.status!,
        result: result.result ?? null,
        payout: result.payout ?? 0,
        playerCards: result.playerCards!,
        playerScore: result.playerScore!,
        dealerCards: result.dealerCards!,
        dealerHoleCardHidden: result.dealerHoleCardHidden!,
      })

      if (result.status === 'settled') {
        setMessage(
          `${getResultLabel(result.result ?? null)} 払戻し：${result.payout ?? 0} CHIPS`
        )
      } else {
        setMessage(
          action === 'hit'
            ? 'カードを引きました'
            : 'ゲームを続行しています'
        )
      }
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'ゲーム処理に失敗しました'
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="blackjack-page">
      <header className="bj-header">
        <button
          className="bj-back"
          onClick={onBack}
          disabled={busy}
        >
          ← カジノへ戻る
        </button>

        <h1>BLACKJACK</h1>
        <p>PLAYER VS DEALER</p>
      </header>

      <section className="bj-balance">
        <span>YOUR CHIP BALANCE</span>
        <strong>
          {balance === null
            ? '---'
            : balance.toLocaleString('ja-JP')}
        </strong>
        <span>CHIPS</span>
      </section>

      {message && (
        <div className="bj-message" aria-live="polite">
          {message}
        </div>
      )}

      {busy && (
        <p className="bj-loading">
          読み込み中...
        </p>
      )}

      {!game && !busy && (
        <section className="bj-bet-panel">
          <h2>BET AMOUNT</h2>

          <p>賭けるチップを選んでください</p>

          <div className="bj-bet-options">
            {[100, 200, 500, 1000].map(amount => (
              <button
                key={amount}
                className={bet === amount ? 'selected' : ''}
                onClick={() => setBet(amount)}
              >
                {amount.toLocaleString('ja-JP')}
              </button>
            ))}
          </div>

          <button
            className="bj-primary"
            onClick={startGame}
            disabled={busy || balance === null || balance < bet}
          >
            DEAL
          </button>

          {balance !== null && balance < bet && (
            <p className="bj-error">
              チップが不足しています
            </p>
          )}

          <p className="bj-note">
            100～1,000 CHIPS / 100 CHIPS単位
          </p>
        </section>
      )}

      {game && (
        <section className="bj-table">
          <div className="bj-dealer">
            <h2>DEALER</h2>

            <div className="bj-cards">
              {game.dealerCards.map((card, index) => (
                <PlayingCard
                  key={`${card.suit}-${card.rank}-${index}`}
                  card={card}
                />
              ))}

              {game.dealerHoleCardHidden && <HiddenCard />}
            </div>

            <p>
              {game.dealerHoleCardHidden
                ? 'HOLE CARD HIDDEN'
                : `DEALER ${game.dealerCards.length > 0 ? 'RESULT' : ''}`}
            </p>
          </div>

          <div className="bj-table-divider" />

          <div className="bj-player">
            <h2>YOUR HAND</h2>

            <div className="bj-cards">
              {game.playerCards.map((card, index) => (
                <PlayingCard
                  key={`${card.suit}-${card.rank}-${index}`}
                  card={card}
                />
              ))}
            </div>

            <div className="bj-score">
              {game.playerScore}
            </div>
          </div>

          <div className="bj-bet-info">
            <span>CURRENT BET</span>
            <strong>
              {game.bet.toLocaleString('ja-JP')} CHIPS
            </strong>
          </div>

          {game.status === 'active' && (
            <div className="bj-actions">
              <button
                className="bj-action-button hit"
                onClick={() => performAction('hit')}
                disabled={busy}
              >
                HIT
              </button>

              <button
                className="bj-action-button stand"
                onClick={() => performAction('stand')}
                disabled={busy}
              >
                STAND
              </button>

              <button
                className="bj-action-button double"
                onClick={() => performAction('double')}
                disabled={
                  busy ||
                  game.playerCards.length !== 2
                }
              >
                DOUBLE
              </button>
            </div>
          )}

          {game.status === 'settled' && (
            <div className="bj-finished">
              <h2>{getResultLabel(game.result)}</h2>

              <p>
                払戻し：{game.payout.toLocaleString('ja-JP')} CHIPS
              </p>

              <button
                className="bj-primary"
                onClick={() => {
                  setGame(null)
                  setMessage('')
                }}
                disabled={busy}
              >
                PLAY AGAIN
              </button>
            </div>
          )}
        </section>
      )}

      <footer className="bj-footer">
        17以上でディーラーはSTANDします。
        このゲームは換金できない仮想チップを使用します。
      </footer>
    </main>
  )
}
