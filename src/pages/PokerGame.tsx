import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useRef,
} from 'react'

import { playCasinoSound } from '../casinoSound'

import { analyzePokerOdds } from './pokerOdds'
import { supabase } from '../supabase'
import './PokerGame.css'

type PokerHandResult = {
  handNumber: number
  pot: number
  board: string[]
  winners: Array<{
    userId: string
    username: string
    role: string
    bestFive: string[]
    payout: number
  }>
  sidePots: Array<{
    name: string
    amount: number
    winners: string[]
  }>
}

type PokerTableData = {
  id: string
  tableName: string
  status: string
  phase: string
  maxPlayers: number
  buyIn: number
  smallBlind: number
  bigBlind: number
  handNumber: number
  dealerSeat: number | null
  smallBlindSeat: number | null
  bigBlindSeat: number | null
  turnSeat: number | null
  pot: number
  currentBet: number
  minRaise: number
  communityCards: string[]
  version: number
  lastResult: PokerHandResult | null
}

type PokerSeat = {
  username: string
  seatNo: number
  stack: number
  streetBet: number
  handContribution: number
  status: string
  hasActed: boolean
  isMe: boolean
}

type PokerSnapshot = {
  success: boolean
  table: PokerTableData
  myHoleCards: string[]
  players: PokerSeat[]
}

type Props = {
  tableId: string
}

const SUIT_LABELS: Record<string, string> = {
  S: '♠',
  H: '♥',
  D: '♦',
  C: '♣',
}

const RANK_LABELS: Record<string, string> = {
  T: '10',
}

const PHASE_LABELS: Record<string, string> = {
  preflop: 'PREFLOP',
  flop: 'FLOP',
  turn: 'TURN',
  river: 'RIVER',
  showdown: 'SHOWDOWN',
}

function formatCard(card: string): {
  rank: string
  suit: string
  red: boolean
} {
  const rank = card[0]
  const suit = card[1]

  return {
    rank: RANK_LABELS[rank] ?? rank,
    suit: SUIT_LABELS[suit] ?? '?',
    red: suit === 'H' || suit === 'D',
  }
}

function PlayingCard({
  card,
}: {
  card: string
}) {
  const value = formatCard(card)

  return (
    <div className={`poker-playing-card ${value.red ? 'red' : ''}`}>
      <strong>{value.rank}</strong>
      <span>{value.suit}</span>
    </div>
  )
}

function CardBack() {
  return (
    <div className="poker-playing-card card-back">
      <span>★</span>
    </div>
  )
}

async function pokerRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const { data, error } = await supabase.auth.getSession()

  if (error || !data.session) {
    throw new Error('ログイン情報を取得できません')
  }

  const response = await fetch(path, {
    ...options,
    headers: {
      Authorization: `Bearer ${data.session.access_token}`,
      ...(options.body
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...options.headers,
    },
  })

  const result = await response.json() as T & {
    error?: string
  }

  if (!response.ok) {
    throw new Error(result.error || '通信に失敗しました')
  }

  return result
}

// =====================================
// 初心者向けポーカーガイド
// =====================================

function PokerGuide() {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <>
      <div className="poker-guide-toolbar">
        <button
          type="button"
          className="poker-guide-open-button"
          onClick={() => setIsOpen(true)}
        >
          📖 初心者ガイド・役の強さ
        </button>
      </div>

      {isOpen && (
        <div
          className="poker-guide-overlay"
          onClick={() => setIsOpen(false)}
        >
          <section
            className="poker-guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="poker-guide-title"
            onClick={event => event.stopPropagation()}
          >
            <header className="poker-guide-header">
              <h2 id="poker-guide-title">
                ♠ テキサスホールデム入門
              </h2>

              <button
                type="button"
                className="poker-guide-close-button"
                onClick={() => setIsOpen(false)}
                aria-label="ガイドを閉じる"
              >
                ×
              </button>
            </header>

            <div className="poker-guide-body">

              <section className="poker-guide-section">
                <h3>🏆 ポーカーの役の強さ</h3>

                <p className="poker-guide-description">
                  上にある役ほど強くなります。
                  1位から順番に確認しましょう。
                </p>

                <ol className="poker-guide-ranking">
                  <li>
                    <span className="poker-guide-number">1</span>
                    <div>
                      <strong>ロイヤルフラッシュ</strong>
                      <p>同じマークの A・K・Q・J・10。</p>
                      <small>例：♠A ♠K ♠Q ♠J ♠10</small>
                    </div>
                  </li>

                  <li>
                    <span className="poker-guide-number">2</span>
                    <div>
                      <strong>ストレートフラッシュ</strong>
                      <p>同じマークで数字が5枚連続。</p>
                      <small>例：♥9 ♥8 ♥7 ♥6 ♥5</small>
                    </div>
                  </li>

                  <li>
                    <span className="poker-guide-number">3</span>
                    <div>
                      <strong>フォーカード</strong>
                      <p>同じ数字が4枚。</p>
                      <small>例：K K K K 2</small>
                    </div>
                  </li>

                  <li>
                    <span className="poker-guide-number">4</span>
                    <div>
                      <strong>フルハウス</strong>
                      <p>同じ数字3枚と、同じ数字2枚の組み合わせ。</p>
                      <small>例：Q Q Q 7 7</small>
                    </div>
                  </li>

                  <li>
                    <span className="poker-guide-number">5</span>
                    <div>
                      <strong>フラッシュ</strong>
                      <p>同じマークが5枚。数字の連続は不要。</p>
                      <small>例：♠A ♠J ♠8 ♠5 ♠2</small>
                    </div>
                  </li>

                  <li>
                    <span className="poker-guide-number">6</span>
                    <div>
                      <strong>ストレート</strong>
                      <p>マークに関係なく数字が5枚連続。</p>
                      <small>例：9 8 7 6 5</small>
                    </div>
                  </li>

                  <li>
                    <span className="poker-guide-number">7</span>
                    <div>
                      <strong>スリーカード</strong>
                      <p>同じ数字が3枚。</p>
                      <small>例：8 8 8 K 3</small>
                    </div>
                  </li>

                  <li>
                    <span className="poker-guide-number">8</span>
                    <div>
                      <strong>ツーペア</strong>
                      <p>同じ数字2枚の組み合わせが2組。</p>
                      <small>例：A A 7 7 K</small>
                    </div>
                  </li>

                  <li>
                    <span className="poker-guide-number">9</span>
                    <div>
                      <strong>ワンペア</strong>
                      <p>同じ数字が2枚。</p>
                      <small>例：J J A 8 4</small>
                    </div>
                  </li>

                  <li>
                    <span className="poker-guide-number">10</span>
                    <div>
                      <strong>ハイカード</strong>
                      <p>上記の役がない状態。一番強い数字で勝負します。</p>
                      <small>例：A J 9 6 3</small>
                    </div>
                  </li>
                </ol>

                <p className="poker-guide-tip">
                  ※同じ役同士なら、役を構成する数字や残りのカードの数字を比べます。
                  すべて同じ強さなら引き分けとなり、ポットを分けます。
                  マークの種類自体に強弱はありません。
                </p>
              </section>

              <section className="poker-guide-section">
                <h3>🃏 ゲームの基本ルール</h3>

                <p>
                  最初に自分だけが見られる手札を2枚受け取ります。
                  その後、全員が使えるコミュニティカードが最大5枚公開されます。
                </p>

                <div className="poker-guide-flow">
                  <div>
                    <strong>① プリフロップ</strong>
                    <span>各プレイヤーに手札2枚が配られます。</span>
                  </div>

                  <div>
                    <strong>② フロップ</strong>
                    <span>コミュニティカードが3枚公開されます。</span>
                  </div>

                  <div>
                    <strong>③ ターン</strong>
                    <span>4枚目のカードが公開されます。</span>
                  </div>

                  <div>
                    <strong>④ リバー</strong>
                    <span>最後の5枚目が公開されます。</span>
                  </div>

                  <div>
                    <strong>⑤ ショーダウン</strong>
                    <span>残ったプレイヤーの役を比べ、勝者を決めます。</span>
                  </div>
                </div>

                <p className="poker-guide-tip">
                  ※手札2枚とコミュニティカード5枚、合計7枚から
                  最も強い5枚を選びます。自分の手札は0〜2枚使う場合があり、
                  コミュニティカードだけで役が完成することもあります。
                </p>
              </section>

              <section className="poker-guide-section">
                <h3>🎮 操作ボタンの意味</h3>

                <div className="poker-guide-actions">
                  <div>
                    <strong className="guide-fold">FOLD</strong>
                    <p>今回の勝負から降ります。すでにポットに入れたチップは戻りません。</p>
                  </div>

                  <div>
                    <strong className="guide-check">CHECK</strong>
                    <p>追加でチップを賭けずに順番を回します。自分が合わせるベットがないときに使えます。</p>
                  </div>

                  <div>
                    <strong className="guide-call">CALL</strong>
                    <p>現在のベット額に合わせてチップを出します。</p>
                  </div>

                  <div>
                    <strong className="guide-bet">BET</strong>
                    <p>まだ誰もベットしていないときに、最初のチップを賭けます。</p>
                  </div>

                  <div>
                    <strong className="guide-raise">RAISE</strong>
                    <p>すでに出ているベット額より、さらに大きな額を賭けます。</p>
                  </div>

                  <div>
                    <strong className="guide-all-in">ALL-IN</strong>
                    <p>自分の残りチップをすべて賭けます。状況によってサイドポットが発生します。</p>
                  </div>
                </div>
              </section>

              <section className="poker-guide-section">
                <h3>💰 ブラインドとポット</h3>

                <p>
                  ハンド開始時には、指定されたプレイヤーが強制的にチップを出します。
                  これをブラインドと呼びます。
                </p>

                <div className="poker-guide-blinds">
                  <div>
                    <span>SMALL BLIND</span>
                    <strong>10 CHIP</strong>
                  </div>

                  <div>
                    <span>BIG BLIND</span>
                    <strong>20 CHIP</strong>
                  </div>
                </div>

                <p>
                  プレイヤーが賭けたチップはポットに集まります。
                  最後まで残ったプレイヤー、またはショーダウンで最も強い役を作ったプレイヤーが
                  ポットを獲得します。
                </p>

                <p className="poker-guide-tip">
                  ※ALL-INしたプレイヤーがいる場合、賭けた額に応じて
                  メインポットとサイドポットに分かれることがあります。
                </p>
              </section>

              <p className="poker-guide-footer">
                このゲームは仮想CHIP専用です。
              </p>

            </div>

            <button
              type="button"
              className="poker-guide-done-button"
              onClick={() => setIsOpen(false)}
            >
              ゲームに戻る
            </button>
          </section>
        </div>
      )}
    </>
  )
}

export default function PokerGame({ tableId }: Props) {
  const [snapshot, setSnapshot] =
    useState<PokerSnapshot | null>(null)

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [amountText, setAmountText] = useState('20')
  const [message, setMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const previousMyTurnRef = useRef<boolean | null>(null)
  const previousResultHandRef = useRef<number | null>(null)

  // 自分の番になったときの効果音
  useEffect(() => {
    if (!snapshot) return

    const me = snapshot.players.find(player => player.isMe)

    const isMyTurn =
      !!me &&
      snapshot.table.status === 'playing' &&
      snapshot.table.turnSeat === me.seatNo &&
      me.status === 'active' &&
      snapshot.table.phase !== 'showdown'

    if (isMyTurn && previousMyTurnRef.current !== true) {
      playCasinoSound('yourTurn')
    }

    previousMyTurnRef.current = isMyTurn
  }, [snapshot])

  // 自分がチップを獲得したときの効果音
  useEffect(() => {
    if (!snapshot) return

    const result = snapshot.table.lastResult

    if (!result) return

    // 同じハンドで何度も鳴らさない
    if (previousResultHandRef.current === result.handNumber) {
      return
    }

    previousResultHandRef.current = result.handNumber

    const me = snapshot.players.find(player => player.isMe)

    if (!me) return

    const iWon = result.winners.some(
      winner =>
        winner.username === me.username &&
        winner.payout > 0
    )

    if (iWon) {
      playCasinoSound('chipWin')
    }
  }, [snapshot])

  // ハンドの役と確率を計算
    const odds = useMemo(() => {
    if (
        !snapshot ||
        snapshot.myHoleCards.length !== 2 ||
        snapshot.table.status !== 'playing'
    ) {
        return null
    }

    try {
        return analyzePokerOdds(
        snapshot.myHoleCards,
        snapshot.table.communityCards
        )
    } catch (error) {
        console.error('poker odds calculation failed:', error)
        return null
    }
    }, [
    snapshot?.myHoleCards.join(','),
    snapshot?.table.communityCards.join(','),
    snapshot?.table.status,
    ])

  // 最新の対戦状態を取得
  const loadState = useCallback(async () => {
    try {
      const result = await pokerRequest<PokerSnapshot>(
        `/api/casino/poker/table?tableId=${encodeURIComponent(tableId)}`
      )

      setSnapshot(result)
      setErrorMessage('')
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'ゲーム情報を取得できませんでした'
      )
    } finally {
      setLoading(false)
    }
  }, [tableId])

  // 3秒ごとに対戦状態を更新
  useEffect(() => {
    void loadState()

    const timer = window.setInterval(() => {
      void loadState()
    }, 3000)

    return () => window.clearInterval(timer)
  }, [loadState])

  // アクション送信
  async function sendAction(
    action: string,
    amount = 0
  ) {
    if (!snapshot || busy) return

    setBusy(true)
    setMessage('')
    setErrorMessage('')

    try {
      await pokerRequest(
        '/api/casino/poker/action',
        {
          method: 'POST',
          body: JSON.stringify({
            tableId,
            action,
            amount,
            expectedVersion: snapshot.table.version,
          }),
        }
      )

      setMessage('アクションを受け付けました')
      await loadState()

    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'アクションに失敗しました'
      )

      await loadState()
    } finally {
      setBusy(false)
    }
  }

  // 次のハンドを開始
    async function startNextHand() {
    if (!snapshot || busy) return

    setBusy(true)
    setMessage('')
    setErrorMessage('')

    try {
        await pokerRequest(
        '/api/casino/poker/start',
        {
            method: 'POST',
            body: JSON.stringify({ tableId }),
        }
        )

        setMessage('次のハンドを開始しました')
        await loadState()

    } catch (error) {
        setErrorMessage(
        error instanceof Error
            ? error.message
            : '次のハンドを開始できませんでした'
        )

        await loadState()
    } finally {
        setBusy(false)
    }
    }

  if (loading && !snapshot) {
    return (
      <section className="poker-game">
        <PokerGuide />
        <p className="poker-game-loading">
          ゲームを読み込んでいます...
        </p>
      </section>
    )
  }

  if (!snapshot) {
    return (
      <section className="poker-game">
        <PokerGuide />
        <p className="poker-game-error">
          {errorMessage || 'ゲーム情報を取得できませんでした'}
        </p>

        <button onClick={() => void loadState()}>
          再読み込み
        </button>
      </section>
    )
  }
  // 役の計算結果を確認
const { table, players, myHoleCards } = snapshot
const me = players.find(player => player.isMe)

// =====================================
// 精算終了後の結果画面
// =====================================

if (table.status === 'waiting' && table.lastResult) {
  const result = table.lastResult

  return (
    <section className="poker-game">
      <PokerGuide />

      <header className="poker-game-header">
        <div>
          <span>HAND RESULT</span>
          <strong>#{result.handNumber}</strong>
        </div>

        <div>
          <span>TOTAL POT</span>
          <strong>
            {result.pot.toLocaleString('ja-JP')} CHIP
          </strong>
        </div>
      </header>

      <div className="poker-result-panel">
        <h2>🏆 SHOWDOWN RESULT</h2>

        <p className="poker-result-board-label">
          COMMUNITY CARDS
        </p>

        <div className="poker-community-cards">
          {result.board.map((card, index) => (
            <div className="poker-card-slot" key={index}>
              <PlayingCard card={card} />
            </div>
          ))}
        </div>

        <h3>WINNERS</h3>

        {result.winners.map(winner => (
          <div
            className="poker-winner"
            key={winner.userId}
          >
            <strong>{winner.username}</strong>

            <span>{winner.role}</span>

            {winner.bestFive.length > 0 && (
              <div className="poker-winning-cards">
                {winner.bestFive.map((card, index) => (
                  <PlayingCard
                    key={`${card}-${index}`}
                    card={card}
                  />
                ))}
              </div>
            )}

            <strong className="poker-winning-payout">
              +{winner.payout.toLocaleString('ja-JP')} CHIP
            </strong>
          </div>
        ))}

        <h3>SIDE POT DETAILS</h3>

        {result.sidePots.map((pot, index) => (
          <div
            className="poker-side-pot"
            key={`${pot.name}-${index}`}
          >
            <span>{pot.name}</span>

            <strong>
              {pot.amount.toLocaleString('ja-JP')} CHIP
            </strong>

            <span>
              勝者：{pot.winners.join('・')}
            </span>
          </div>
        ))}

        {errorMessage && (
          <p className="poker-action-error">
            {errorMessage}
          </p>
        )}

        {me?.seatNo === 0 ? (
          <button
            className="poker-next-hand-button"
            onClick={() => void startNextHand()}
            disabled={busy}
          >
            {busy ? 'PROCESSING...' : '♠ NEXT HAND'}
          </button>
        ) : (
          <p className="poker-waiting-turn">
            テーブル作成者が次のハンドを開始するまでお待ちください。
          </p>
        )}

        <button
          className="poker-refresh-button"
          onClick={() => void loadState()}
          disabled={busy}
        >
          ↻ 更新
        </button>

      </div>

    </section>
  )
}

// まだ次のハンドが開始されていない場合
if (table.status === 'waiting') {
  return (
    <section className="poker-game">
      <PokerGuide />
      <p className="poker-waiting-turn">
        次のハンドを待っています...
      </p>
    </section>
  )
}

    // 役の計算結果を確認
    if (!odds) {
    return (
        <section className="poker-game">
          <PokerGuide />
        <p className="poker-game-error">
            役の計算に失敗しました。
            カード情報を再読み込みしてください。
        </p>

        <button onClick={() => void loadState()}>
            再読み込み
        </button>
        </section>
    )
    }

    const isExactOdds = odds.exact

    const suitNames: Record<string, string> = {
    S: '♠ スペード',
    H: '♥ ハート',
    D: '♦ ダイヤ',
    C: '♣ クラブ',
    }

    function displayPercent(value: number, hits: number) {
    if (hits === 0 && value === 0) {
        return isExactOdds ? '0%' : '<0.01%（推定）'
    }

    const percentage = value * 100

    if (percentage > 0 && percentage < 0.005) {
        return '<0.01%'
    }

    return `約${percentage.toFixed(2)}%`
    }

  const isMyTurn =
    !!me &&
    table.turnSeat === me.seatNo &&
    me.status === 'active' &&
    table.phase !== 'showdown'

  const toCall = me
    ? Math.max(0, table.currentBet - me.streetBet)
    : 0

  const amount = Number(amountText)

  const minActionAmount =
    table.currentBet === 0
      ? table.minRaise
      : toCall + table.minRaise

  const validAmount =
    Number.isSafeInteger(amount) &&
    amount > 0 &&
    amount <= (me?.stack ?? 0)

  const canBet =
    isMyTurn &&
    !me?.hasActed &&
    table.currentBet === 0 &&
    validAmount &&
    amount >= table.minRaise

  const canRaise =
    isMyTurn &&
    !me?.hasActed &&
    table.currentBet > 0 &&
    validAmount &&
    amount >= minActionAmount

  const isShowdown = table.phase === 'showdown'

  function seatLabels(seatNo: number) {
    const labels: string[] = []

    if (table.dealerSeat === seatNo) {
      labels.push('D')
    }

    if (table.smallBlindSeat === seatNo) {
      labels.push('SB')
    }

    if (table.bigBlindSeat === seatNo) {
      labels.push('BB')
    }

    return labels.join(' / ')
  }

  return (
    <section className="poker-game">
      <PokerGuide />

      <header className="poker-game-header">
        <div>
          <span>HAND</span>
          <strong>#{table.handNumber}</strong>
        </div>

        <div>
          <span>PHASE</span>
          <strong>
            {PHASE_LABELS[table.phase] ?? table.phase}
          </strong>
        </div>
      </header>

      <div className="poker-felt">

        <div className="poker-pot">
          <span>POT</span>
          <strong>
            {table.pot.toLocaleString('ja-JP')} CHIP
          </strong>
        </div>

        <div className="poker-community">
          <p>COMMUNITY CARDS</p>

          <div className="poker-community-cards">
            {Array.from({ length: 5 }).map((_, index) => {
              const card = table.communityCards[index]

              return (
                <div
                  className="poker-card-slot"
                  key={index}
                >
                  {card ? (
                    <PlayingCard card={card} />
                  ) : (
                    <div className="poker-empty-card" />
                  )}
                </div>
              )
            })}
          </div>
        </div>

        <div className="poker-table-status">
          {isShowdown
            ? 'SHOWDOWN'
            : isMyTurn
              ? 'YOUR TURN'
              : table.turnSeat === null
                ? 'WAITING'
                : `SEAT ${table.turnSeat + 1} TURN`}
        </div>

      </div>

      <section className="poker-odds-panel">

       <h3>♠ HAND ANALYSIS</h3>

        <div className="poker-odds-current">
            <span>現在の役</span>
            <strong>{odds.currentRole}</strong>
        </div>

        <div className="poker-odds-item">
            <span>理論上の最大役</span>
            <strong>
            {odds.maxRole}
            （
            {displayPercent(
                odds.maxRoleProbability,
                odds.maxRoleHits
            )}
            ）
            </strong>
        </div>

        {odds.bestUpgradeRole && (
            <div className="poker-odds-item">
            <span>最も起こりやすい上位役</span>
            <strong>
                {odds.bestUpgradeRole}
                （
                {(
                odds.bestUpgradeProbability * 100
                ).toFixed(2)}
                %）
            </strong>
            </div>
        )}

        {odds.flushDraw && (
            <div className="poker-odds-item">
            <span>フラッシュドロー</span>
            <strong>
                {suitNames[odds.flushDraw.suit]}フラッシュ
                （
                {(odds.flushDraw.probability * 100).toFixed(2)}
                %）
            </strong>
            </div>
        )}

        <p className="poker-odds-note">
            {odds.exact
            ? `残りカードの全${odds.sampleCount.toLocaleString()}通りを計算`
            : `${odds.sampleCount.toLocaleString()}回のシミュレーションによる推定`}
        </p>

        <p className="poker-odds-note">
              ※手札2枚とコミュニティカード5枚の計7枚から、
                最も強い5枚を選びます。手札は0〜2枚使います。
        </p>

        </section>
        

      <div className="poker-players">
        <h3>PLAYERS</h3>

        <div className="poker-player-grid">
          {players.map(player => {
            const isTurn =
              table.turnSeat === player.seatNo &&
              !isShowdown

            return (
              <article
                key={player.seatNo}
                className={[
                  'poker-player-card',
                  player.isMe ? 'my-seat' : '',
                  isTurn ? 'active-turn' : '',
                  player.status === 'folded' ? 'folded-seat' : '',
                ].join(' ')}
              >

                <div className="poker-seat-heading">
                  <span>SEAT {player.seatNo + 1}</span>

                  {seatLabels(player.seatNo) && (
                    <strong>
                      {seatLabels(player.seatNo)}
                    </strong>
                  )}
                </div>

                <h4>
                  {player.username}
                  {player.isMe ? '（あなた）' : ''}
                </h4>

                <div className="poker-stack">
                  {player.stack.toLocaleString('ja-JP')} CHIP
                </div>

                <div className="poker-street-bet">
                  BET：{player.streetBet.toLocaleString('ja-JP')}
                </div>

                <div className="poker-player-status">
                  {player.status === 'folded'
                    ? 'FOLDED'
                    : player.status === 'all_in'
                      ? 'ALL-IN'
                      : isTurn
                        ? 'TURN'
                        : player.status.toUpperCase()}
                </div>

                <div className="poker-opponent-cards">
                  {player.isMe ? (
                    myHoleCards.map((card, index) => (
                      <PlayingCard
                        card={card}
                        key={`${card}-${index}`}
                      />
                    ))
                  ) : (
                    <>
                      <CardBack />
                      <CardBack />
                    </>
                  )}
                </div>

              </article>
            )
          })}
        </div>
      </div>

      <div className="poker-action-panel">

        <h3>YOUR ACTION</h3>

        {errorMessage && (
          <div className="poker-action-error">
            {errorMessage}
          </div>
        )}

        {message && (
          <div className="poker-action-message">
            {message}
          </div>
        )}

        {!me ? (
          <p>参加者情報を取得できません。</p>
        ) : isShowdown ? (
          <div className="poker-showdown-notice">
            <strong>SHOWDOWN</strong>
            <p>
              ベットアクションは終了しました。
              勝敗判定・チップ精算機能は次の実装段階です。
            </p>
          </div>
        ) : me.status !== 'active' ? (
          <p>現在の状態では操作できません。</p>
        ) : !isMyTurn ? (
          <p className="poker-waiting-turn">
            他のプレイヤーの操作を待っています...
          </p>
        ) : (
          <>
            <div className="poker-turn-info">
              {toCall > 0 ? (
                <>
                  コールに必要な額：
                  <strong>
                    {toCall.toLocaleString('ja-JP')} CHIP
                  </strong>
                </>
              ) : (
                <strong>CHECK可能です</strong>
              )}

              <span>
                あなたの残りチップ：
                {me.stack.toLocaleString('ja-JP')} CHIP
              </span>
            </div>

            <label className="poker-amount-label">
              投入する追加CHIP数
              <input
                type="number"
                min="1"
                max={me.stack}
                step="1"
                value={amountText}
                onChange={event => setAmountText(event.target.value)}
                disabled={busy || me.stack <= 0}
              />
            </label>

            <p className="poker-minimum">
              {table.currentBet === 0
                ? `最低BET：${table.minRaise} CHIP`
                : `最低RAISE投入額：${minActionAmount} CHIP（コール分を含む）`}
            </p>

            <div className="poker-action-buttons">

              <button
                className="fold-button"
                onClick={() => void sendAction('fold')}
                disabled={busy}
              >
                FOLD
              </button>

              {toCall === 0 ? (
                <button
                  className="check-button"
                  onClick={() => void sendAction('check')}
                  disabled={busy}
                >
                  CHECK
                </button>
              ) : (
                <button
                  className="call-button"
                  onClick={() => void sendAction('call')}
                  disabled={busy || me.stack === 0}
                >
                  CALL {Math.min(toCall, me.stack)}
                </button>
              )}

              {table.currentBet === 0 ? (
                <button
                  className="bet-button"
                  onClick={() => void sendAction('bet', amount)}
                  disabled={busy || !canBet}
                >
                  BET
                </button>
              ) : (
                <button
                  className="raise-button"
                  onClick={() => void sendAction('raise', amount)}
                  disabled={busy || !canRaise}
                >
                  RAISE
                </button>
              )}

              <button
                className="all-in-button"
                onClick={() => void sendAction('all_in')}
                disabled={busy || me.stack <= 0}
              >
                ALL-IN
              </button>

            </div>
          </>
        )}

        {busy && (
          <p className="poker-processing">
            処理中...
          </p>
        )}

        <button
          className="poker-refresh-button"
          onClick={() => void loadState()}
          disabled={busy}
        >
          ↻ ゲーム状態を更新
        </button>

      </div>

      <footer className="poker-game-footer">
        仮想チップ専用ゲーム
      </footer>

    </section>
  )
}