import PokerGame from './PokerGame'
import { useCallback, useEffect, useState } from 'react'
import {
  playCasinoSound,
  unlockCasinoAudio,
} from '../casinoSound'
import { supabase } from '../supabase'
import './PokerLobby.css'
const BUY_IN_OPTIONS = [500, 1000, 5000] as const
type PokerPlayer = {
  username: string
  seatNo: number
  stack: number
  status: string
  isMe: boolean
}

type PokerTable = {
  id: string
  tableName: string
  status: string
  phase: string
  maxPlayers: number
  playerCount: number
  buyIn: number
  smallBlind: number
  bigBlind: number
  handNumber: number
  pot: number
  createdAt: string
  players: PokerPlayer[]
}

type Props = {
  onBack: () => void
  onBalanceChange: (balance: number) => void
}

type ApiResponse<T> = T & {
  success?: boolean
  error?: string
}

async function pokerApi<T>(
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

  const result = await response.json() as ApiResponse<T>

    if (!response.ok) {
    throw new Error(
        `${path} [HTTP ${response.status}]: ${
        result.error || '通信に失敗しました'
        }`
    )
    }

  return result
}

export default function PokerLobby({
  onBack,
  onBalanceChange,
}: Props) {
  const [tables, setTables] = useState<PokerTable[]>([])
  const [myTable, setMyTable] = useState<PokerTable | null>(null)
  const [balance, setBalance] = useState<number | null>(null)

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [selectedBuyIn, setSelectedBuyIn] = useState(500)

  // ロビー更新
  const loadLobby = useCallback(async () => {
    try {
      const [wallet, lobby] = await Promise.all([
        pokerApi<{ balance: number }>('/api/casino/wallet'),

        pokerApi<{ tables: PokerTable[] }>(
          '/api/casino/poker/lobby'
        ),
      ])

      const currentBalance = Number(wallet.balance)

      setBalance(currentBalance)
      onBalanceChange(currentBalance)

      setTables(lobby.tables)

      // 再読み込み後も自分の参加テーブルを復元
      const currentTable = lobby.tables.find(table =>
        table.players.some(player => player.isMe)
      )

      setMyTable(currentTable ?? null)
      setErrorMessage('')

    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'ロビーの取得に失敗しました'
      )
    } finally {
      setLoading(false)
    }
  }, [onBalanceChange])

  const gameInProgress = myTable?.status === 'playing'

    useEffect(() => {
    void loadLobby()

    const timer = window.setInterval(() => {
        if (!gameInProgress) {
        void loadLobby()
        }
    }, 7000)

    return () => window.clearInterval(timer)
    }, [loadLobby, gameInProgress])

  // 新しいテーブルを作成
  async function createTable() {
    if (busy || myTable) return

    if (balance === null || balance < selectedBuyIn) {
      setErrorMessage(
        `作成には${selectedBuyIn.toLocaleString('ja-JP')} CHIP必要です`
      )
      return
    }

    setBusy(true)
    setMessage('')
    setErrorMessage('')

    try {
      unlockCasinoAudio()

      const result = await pokerApi<{
        tableId: string
        balance: number
      }>('/api/casino/poker/create', {
        method: 'POST',
        body: JSON.stringify({
          buyIn: selectedBuyIn,
        }),
      })

      setBalance(Number(result.balance))
      onBalanceChange(Number(result.balance))

      playCasinoSound('pokerJoin')
      setMessage('テーブルを作成しました')

      await loadLobby()

    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'テーブル作成に失敗しました'
      )
    } finally {
      setBusy(false)
    }
  }

  // テーブルに参加
  async function joinTable(tableId: string) {
    if (busy || myTable) return

    if (balance === null || balance < 500) {
      setErrorMessage('参加には500 CHIP必要です')
      return
    }

    setBusy(true)
    setMessage('')
    setErrorMessage('')

    try {
      unlockCasinoAudio()
      const result = await pokerApi<{
        balance: number
      }>('/api/casino/poker/join', {
        method: 'POST',
        body: JSON.stringify({ tableId }),
      })

      setBalance(Number(result.balance))
      onBalanceChange(Number(result.balance))

      playCasinoSound('pokerJoin')
      setMessage('テーブルに参加しました')

      await loadLobby()

    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : '参加できませんでした'
      )
    } finally {
      setBusy(false)
    }
  }

  // ゲーム開始
    async function startGame() {
    if (busy || !myTable) return

    if (myTable.playerCount < 2) {
        setErrorMessage('ゲーム開始には2人以上必要です')
        return
    }

    const host = myTable.players.find(player => player.isMe)

    if (!host || host.seatNo !== 0) {
        setErrorMessage('テーブル作成者のみ開始できます')
        return
    }

    setBusy(true)
    setMessage('')
    setErrorMessage('')

    try {
        await pokerApi('/api/casino/poker/start', {
        method: 'POST',
        body: JSON.stringify({
            tableId: myTable.id,
        }),
        })

        setMessage('ゲームを開始しました')
        await loadLobby()

    } catch (error) {
        setErrorMessage(
        error instanceof Error
            ? error.message
            : 'ゲームを開始できませんでした'
        )

        await loadLobby()
    } finally {
        setBusy(false)
    }
    }

  // 待機中のテーブルから退出
  async function leaveTable() {
    if (busy || !myTable) return

    const confirmed = window.confirm(
      'テーブルから退出しますか？残りチップは返却されます。'
    )

    if (!confirmed) return
    unlockCasinoAudio()

    setBusy(true)
    setMessage('')
    setErrorMessage('')

    try {
      const result = await pokerApi<{
        refunded: number
        balance: number
      }>('/api/casino/poker/leave', {
        method: 'POST',
        body: JSON.stringify({
          tableId: myTable.id,
        }),
      })

      setBalance(Number(result.balance))
      onBalanceChange(Number(result.balance))

      setMyTable(null)
      playCasinoSound('pokerLeave')
      setMessage(
        `${Number(result.refunded).toLocaleString('ja-JP')} CHIPを返却しました`
      )

      await loadLobby()

    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : '退出できませんでした'
      )

      await loadLobby()
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="poker-page">

      <header className="poker-header">
        <button
          className="poker-back"
          onClick={onBack}
          disabled={busy}
        >
          ← カジノへ戻る
        </button>

        <h1>TEXAS HOLD'EM</h1>
        <p>PLAYER VS PLAYER</p>
      </header>

      <section className="poker-balance">
        <span>YOUR CHIP BALANCE</span>

        <strong>
          {balance === null
            ? '---'
            : balance.toLocaleString('ja-JP')}
        </strong>

        <span>CHIPS</span>
      </section>

      <section className="poker-rules">
        <h2>TABLE RULES</h2>

        <div>
          <span>PLAYERS</span>
          <strong>2〜6 PLAYERS</strong>
        </div>

        <div>
          <span>BUY IN</span>
          <strong>500 CHIP</strong>
        </div>

        <div>
          <span>SMALL BLIND</span>
          <strong>10 CHIP</strong>
        </div>

        <div>
          <span>BIG BLIND</span>
          <strong>20 CHIP</strong>
        </div>
      </section>

      {message && (
        <div className="poker-message">
          {message}
        </div>
      )}

      {errorMessage && (
        <div className="poker-error">
          {errorMessage}
        </div>
      )}

      {/* 自分が参加しているテーブル */}
      {myTable && (
        <section className="poker-my-table">

          <h2>YOUR TABLE</h2>

          <div className="poker-table-card">

            <h3>{myTable.tableName}</h3>

            <p>
              参加人数：
              {myTable.playerCount}/{myTable.maxPlayers}人
            </p>

            <p>
              あなたのチップ：
              {(
                myTable.players.find(player => player.isMe)?.stack
                ?? 0
              ).toLocaleString('ja-JP')} CHIP
            </p>

            <div className="poker-player-list">
              {myTable.players.map(player => (
                <div
                  key={player.seatNo}
                  className="poker-player"
                >
                  <span>SEAT {player.seatNo + 1}</span>

                  <strong>
                    {player.username}
                    {player.isMe ? '（あなた）' : ''}
                  </strong>

                  <span>
                    {player.stack.toLocaleString('ja-JP')} CHIP
                  </span>
                </div>
              ))}
            </div>

            {myTable.status === 'waiting' ? (
            <>
                <p className="poker-waiting">
                対戦相手の参加を待っています
                </p>

                {myTable.players.find(player => player.isMe)?.seatNo === 0 &&
                myTable.playerCount >= 2 && (
                    <button
                    className="poker-start-button"
                    onClick={startGame}
                    disabled={busy}
                    >
                    {busy ? 'PROCESSING...' : '♠ GAME START'}
                    </button>
                )}

                <button
                className="poker-leave-button"
                onClick={leaveTable}
                disabled={busy}
                >
                {busy ? '処理中...' : 'テーブルから退出'}
                </button>
            </>
            ) : (
            <PokerGame tableId={myTable.id} />
            )}

          </div>
        </section>
      )}

      {/* テーブル作成 */}
      {!myTable && (
        <section className="poker-create-section">
        <p>
          新しい対戦テーブルを作成します。
          BUY-INを選択してください。
        </p>

        <div className="poker-buyin-options">
          {BUY_IN_OPTIONS.map(amount => (
            <button
              key={amount}
              type="button"
              className={
                selectedBuyIn === amount
                  ? 'poker-buyin-option selected'
                  : 'poker-buyin-option'
              }
              onClick={() => setSelectedBuyIn(amount)}
              disabled={busy}
            >
              <strong>{amount.toLocaleString('ja-JP')} CHIP</strong>
              <span>SB {amount / 50} / BB {amount / 25}</span>
            </button>
          ))}
        </div>

        <p className="poker-buyin-selected">
          選択中：
          {selectedBuyIn.toLocaleString('ja-JP')} CHIP
        </p>

          <button
            className="poker-create-button"
            onClick={createTable}
            disabled={
              busy ||
              loading ||
              balance === null ||
              balance < selectedBuyIn
            }
          >
            {busy ? 'PROCESSING...' : '+ CREATE NEW TABLE'}
          </button>
        </section>
      )}

      {/* テーブル一覧 */}
      <section className="poker-lobby-section">

        <div className="poker-section-heading">
          <h2>AVAILABLE TABLES</h2>

          <button
            onClick={() => void loadLobby()}
            disabled={busy || loading}
          >
            ↻ 更新
          </button>
        </div>

        {loading ? (
          <p className="poker-empty">
            ロビーを読み込んでいます...
          </p>
        ) : tables.length === 0 ? (
          <p className="poker-empty">
            現在、テーブルはありません。
            新しいテーブルを作成してください。
          </p>
        ) : (
          <div className="poker-tables">

            {tables.map(table => {
              const full =
                table.playerCount >= table.maxPlayers

              const canJoin =
                table.status === 'waiting' &&
                !full &&
                !myTable

              return (
                <article
                  key={table.id}
                  className="poker-table-card"
                >

                  <div className="poker-table-heading">
                    <h3>{table.tableName}</h3>

                    <span className={
                      table.status === 'waiting'
                        ? 'poker-status waiting'
                        : 'poker-status playing'
                    }>
                      {table.status === 'waiting'
                        ? 'WAITING'
                        : 'PLAYING'}
                    </span>
                  </div>

                  <div className="poker-table-info">

                    <div>
                      <span>PLAYERS</span>
                      <strong>
                        {table.playerCount}/{table.maxPlayers}
                      </strong>
                    </div>

                    <div>
                      <span>BUY IN</span>
                      <strong>{table.buyIn} CHIP</strong>
                    </div>

                    <div>
                      <span>BLINDS</span>
                      <strong>
                        {table.smallBlind}/{table.bigBlind}
                      </strong>
                    </div>

                  </div>

                  <div className="poker-player-list">
                    {table.players.map(player => (
                      <div
                        className="poker-player"
                        key={player.seatNo}
                      >
                        <span>SEAT {player.seatNo + 1}</span>

                        <strong>
                          {player.username}
                          {player.isMe ? '（あなた）' : ''}
                        </strong>

                        <span>
                          {player.stack.toLocaleString('ja-JP')} CHIP
                        </span>
                      </div>
                    ))}
                  </div>

                  {canJoin && (
                    <button
                      className="poker-join-button"
                      onClick={() => joinTable(table.id)}
                      disabled={busy || balance === null || balance < 500}
                    >
                      {busy ? 'PROCESSING...' : 'JOIN TABLE'}
                    </button>
                  )}

                  {!myTable && full && (
                    <p className="poker-full">
                      FULL
                    </p>
                  )}

                  {table.status === 'playing' && (
                    <p className="poker-full">
                      対戦中
                    </p>
                  )}

                </article>
              )
            })}

          </div>
        )}

      </section>

      <footer className="poker-footer">
        このゲームは換金できない仮想チップを使用します。
      </footer>

    </main>
  )
}