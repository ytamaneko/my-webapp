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

type HandStatus =
  | 'active'
  | 'pending'
  | 'stood'
  | 'bust'

type PlayerHand = {
  cards: Card[]
  bet: number
  splitAces: boolean
  status: HandStatus
  result?: string | null
  payout?: number
  score?: number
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
  playerHands?: PlayerHand[]
  activeHandIndex?: number
  isSplit?: boolean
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
    split_complete: 'スプリットの勝負が終了しました',
  }

  return result ? labels[result] ?? result : ''
}

function getCardScore(cards: Card[]): number {
  let total = 0
  let aces = 0

  for (const card of cards) {
    if (card.rank === 'A') {
      total += 11
      aces++
    } else if (['10', 'J', 'Q', 'K'].includes(card.rank)) {
      total += 10
    } else {
      total += Number(card.rank)
    }
  }

  while (total > 21 && aces > 0) {
    total -= 10
    aces--
  }

  return total
}

function getSplitValue(rank: string): string {
  if (rank === 'A') return 'A'

  if (['10', 'J', 'Q', 'K'].includes(rank)) {
    return '10'
  }

  return rank
}

function getHandStatusLabel(status: HandStatus): string {
  const labels: Record<HandStatus, string> = {
    active: 'プレイ中',
    pending: '次の手札',
    stood: 'スタンド',
    bust: 'バースト',
  }

  return labels[status]
}

// APIから受け取ったデータを画面用に整理
function toGameState(data: ApiResponse): GameState {
  const playerCards = data.playerCards ?? []
  const bet = Number(data.bet ?? 0)
  const status = data.status ?? 'active'

  const playerHands = data.playerHands?.length
    ? data.playerHands
    : [{
        cards: playerCards,
        bet,
        splitAces: false,
        status: status === 'settled' ? 'stood' as const : 'active' as const,
        result: data.result ?? null,
        payout: data.payout ?? 0,
      }]

  return {
    gameId: data.gameId ?? '',
    bet,
    status,
    result: data.result ?? null,
    payout: data.payout ?? 0,
    playerCards,
    playerScore: data.playerScore ?? getCardScore(playerCards),
    dealerCards: data.dealerCards ?? [],
    dealerHoleCardHidden: data.dealerHoleCardHidden ?? false,
    playerHands,
    activeHandIndex:
      data.activeHandIndex ?? (status === 'active' ? 0 : -1),
    isSplit: data.isSplit ?? playerHands.length > 1,
  }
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

      setGame(toGameState(result))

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
    action: 'hit' | 'stand' | 'double' | 'split'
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

      setGame(toGameState(result))

      if (result.status === 'settled') {
        setMessage(
          `${getResultLabel(result.result ?? null)} 払戻し：${result.payout ?? 0} CHIPS`
        )
      } else {
        setMessage(
          action === 'split'
            ? '手札を2つに分けました'
            : action === 'hit'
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

  const displayedHands: PlayerHand[] = game
    ? game.playerHands?.length
      ? game.playerHands
      : [{
          cards: game.playerCards,
          bet: game.bet,
          splitAces: false,
          status: game.status === 'active' ? 'active' : 'stood',
          result: game.result,
          payout: game.payout,
        }]
    : []

  const currentHandIndex = game?.activeHandIndex ??
    (game?.status === 'active' ? 0 : -1)

  const activeHand =
    currentHandIndex >= 0
      ? displayedHands[currentHandIndex]
      : undefined

  const canSplit = Boolean(
    game &&
    game.status === 'active' &&
    !game.isSplit &&
    displayedHands.length === 1 &&
    activeHand &&
    activeHand.status === 'active' &&
    activeHand.cards.length === 2 &&
    getSplitValue(activeHand.cards[0].rank) ===
      getSplitValue(activeHand.cards[1].rank) &&
    balance !== null &&
    balance >= activeHand.bet
  )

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
            <h2>{game.isSplit ? 'YOUR HANDS' : 'YOUR HAND'}</h2>

            <div className="bj-hands">
              {displayedHands.map((hand, index) => (
                <div
                  key={index}
                  className={[
                    'bj-hand',
                    game.status === 'active' &&
                    index === currentHandIndex
                      ? 'active'
                      : '',
                    hand.status,
                  ].filter(Boolean).join(' ')}
                >
                  <div className="bj-hand-heading">
                    <strong>HAND {index + 1}</strong>

                    <span className={`bj-hand-status ${hand.status}`}>
                      {getHandStatusLabel(hand.status)}
                    </span>
                  </div>

                  <div className="bj-cards">
                    {hand.cards.map((card, cardIndex) => (
                      <PlayingCard
                        key={`${card.suit}-${card.rank}-${cardIndex}`}
                        card={card}
                      />
                    ))}
                  </div>

                  <div className="bj-score">
                    {hand.score ?? getCardScore(hand.cards)}
                  </div>

                  <p className="bj-hand-bet">
                    BET：{hand.bet.toLocaleString('ja-JP')} CHIPS
                  </p>

                  {hand.splitAces && (
                    <p className="bj-hand-note">
                      Aのスプリット：追加カードなし
                    </p>
                  )}

                  {game.status === 'settled' && hand.result && (
                    <div className="bj-hand-result">
                      <strong>{getResultLabel(hand.result)}</strong>
                      <span>
                        払戻し：
                        {(hand.payout ?? 0).toLocaleString('ja-JP')} CHIP
                      </span>
                    </div>
                  )}
                </div>
              ))}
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
                disabled={busy || !activeHand || activeHand.status !== 'active' || activeHand.splitAces}
              >
                HIT
              </button>

              <button
                className="bj-action-button stand"
                onClick={() => performAction('stand')}
                disabled={busy || !activeHand || activeHand.status !== 'active'}
              >
                STAND
              </button>

              <button
                className="bj-action-button double"
                onClick={() => performAction('double')}
                disabled={
                  busy ||
                  !activeHand ||
                  activeHand.status !== 'active' ||
                  activeHand.cards.length !== 2 ||
                  activeHand.splitAces ||
                  balance === null ||
                  balance < activeHand.bet
                }
              >
                DOUBLE
              </button>

              <button
                className="bj-action-button split"
                onClick={() => performAction('split')}
                disabled={busy || !canSplit}
              >
                SPLIT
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
