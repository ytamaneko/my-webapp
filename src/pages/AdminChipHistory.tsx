import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabase'
import './AdminChipHistory.css'

type HistoryItem = {
  id: string
  username: string
  actorUsername: string | null
  amount: number
  transactionType: string
  details: Record<string, unknown> | null
  createdAt: string
}

type HistoryResult = {
  success: boolean
  history: HistoryItem[]
  page: number
  pageSize: number
  total: number
  hasMore: boolean
}

type Props = {
  onBack: () => void
}

async function loadHistory(page: number): Promise<HistoryResult> {
  const { data, error } = await supabase.auth.getSession()

  if (error || !data.session) {
    throw new Error('ログイン情報を取得できません')
  }

  const response = await fetch(
    `/api/admin/chips/history?page=${page}`,
    {
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
      },
    }
  )

  const result = await response.json() as HistoryResult & {
    error?: string
  }

  if (!response.ok) {
    throw new Error(result.error || '履歴を取得できませんでした')
  }

  return result
}

function getTypeLabel(type: string): string {
  switch (type) {
    case 'signup_bonus':
      return '新規登録ボーナス'

    case 'weekend_bonus':
      return '土日定期ボーナス'

    case 'admin_grant':
      return '管理者による配布'

    default:
      return type
  }
}

function AdminChipHistory({ onBack }: Props) {
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)

  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  const fetchHistory = useCallback(async (targetPage: number) => {
    setLoading(true)
    setMessage('')

    try {
      const result = await loadHistory(targetPage)

      setHistory(result.history)
      setPage(result.page)
      setTotal(result.total)
      setHasMore(result.hasMore)
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : '履歴を取得できませんでした'
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchHistory(1)
  }, [fetchHistory])

  return (
    <main className="admin-history-page">
      <header className="admin-history-header">
        <div>
          <p className="admin-history-eyebrow">MY CASINO</p>
          <h1>CHIP DISTRIBUTION HISTORY</h1>
          <p>CHIP配布履歴</p>
        </div>

        <button type="button" onClick={onBack}>
          管理者ページに戻る
        </button>
      </header>

      <section className="admin-history-summary">
        <p>RECORDED TRANSACTIONS</p>
        <h2>{total.toLocaleString('ja-JP')}</h2>
        <p>記録されている配布履歴</p>
      </section>

      {message && (
        <p className="admin-history-message" role="alert">
          {message}
        </p>
      )}

      <section className="admin-history-list">
        <div className="admin-history-list-header">
          <h2>配布履歴一覧</h2>

          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchHistory(page)}
          >
            更新
          </button>
        </div>

        {loading ? (
          <p>読み込み中...</p>
        ) : history.length === 0 ? (
          <p>まだ配布履歴がありません。</p>
        ) : (
          history.map(item => {
            const description =
              item.details?.description

            return (
              <article
                className="admin-history-card"
                key={item.id}
              >
                <div className="admin-history-card-top">
                  <strong>
                    {getTypeLabel(item.transactionType)}
                  </strong>

                  <span
                    className={
                      item.amount >= 0
                        ? 'admin-history-positive'
                        : 'admin-history-negative'
                    }
                  >
                    {item.amount > 0 ? '+' : ''}
                    {item.amount.toLocaleString('ja-JP')} CHIP
                  </span>
                </div>

                <p>
                  配布先：<strong>{item.username}</strong>
                </p>

                {item.actorUsername && (
                  <p>
                    実行者：{item.actorUsername}
                  </p>
                )}

                {typeof description === 'string' && (
                  <p>{description}</p>
                )}

                <time dateTime={item.createdAt}>
                  {new Date(item.createdAt).toLocaleString(
                    'ja-JP',
                    { timeZone: 'Asia/Tokyo' }
                  )}
                </time>
              </article>
            )
          })
        )}

        <div className="admin-history-pagination">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => void fetchHistory(page - 1)}
          >
            前のページ
          </button>

          <span>{page} ページ</span>

          <button
            type="button"
            disabled={!hasMore || loading}
            onClick={() => void fetchHistory(page + 1)}
          >
            次のページ
          </button>
        </div>
      </section>
    </main>
  )
}

export default AdminChipHistory