import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { supabase } from '../supabase'
import './AdminPage.css'

type AdminUser = {
  id: string
  username: string
  balance: number
  createdAt: string
}

type AdminListResult = {
  success: boolean
  users: AdminUser[]
  page: number
  hasMore: boolean
  totalChipBalance: number
}

async function adminRequest<T>(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  body?: Record<string, unknown>
): Promise<T> {
  const { data, error } = await supabase.auth.getSession()

  if (error || !data.session) {
    throw new Error('ログイン情報を取得できません')
  }

  const response = await fetch(path, {
    method,
    headers: {
      Authorization: `Bearer ${data.session.access_token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })

  const result = await response.json() as T & {
    error?: string
  }

  if (!response.ok) {
    throw new Error(result.error || '管理者処理に失敗しました')
  }

  return result
}

type Props = {
  onBack: () => void
  onHistory: () => void
}

function AdminPage({ onBack, onHistory }: Props) {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [selectedUserId, setSelectedUserId] = useState('')
  const [amount, setAmount] = useState('1000')
  const [search, setSearch] = useState('')

  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [totalChipBalance, setTotalChipBalance] = useState(0)

  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const loadUsers = useCallback(async (nextPage: number) => {
    setLoading(true)

    try {
      const result = await adminRequest<AdminListResult>(
        `/api/admin/users?page=${nextPage}`
      )

      setUsers(result.users)
      setPage(result.page)
      setHasMore(result.hasMore)
      setTotalChipBalance(result.totalChipBalance)

      setSelectedUserId(current =>
        result.users.some(user => user.id === current)
          ? current
          : ''
      )
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'ユーザー一覧を取得できませんでした'
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadUsers(1)
  }, [loadUsers])

  const filteredUsers = useMemo(() => {
    const keyword = search.trim().toLowerCase()

    if (!keyword) return users

    return users.filter(user =>
      user.username.toLowerCase().includes(keyword)
    )
  }, [users, search])

  const selectedUser = users.find(
    user => user.id === selectedUserId
  )

  async function grantChips() {
    const chipAmount = Number(amount)

    if (!selectedUserId) {
      setMessage('配布先ユーザーを選択してください')
      return
    }

    if (
      !Number.isSafeInteger(chipAmount) ||
      chipAmount < 1 ||
      chipAmount > 1000000000
    ) {
      setMessage('配布枚数は1～1,000,000,000 CHIPで指定してください')
      return
    }

    if (busy) return

    setBusy(true)
    setMessage('')

    try {
      const result = await adminRequest<{
        success: boolean
        newBalance: number
        message: string
      }>(
        '/api/admin/chips/grant',
        'POST',
        {
          userId: selectedUserId,
          amount: chipAmount,
        }
      )

      setMessage(
        `${selectedUser?.username ?? 'ユーザー'} に ${chipAmount.toLocaleString('ja-JP')} CHIPを配布しました。新残高：${result.newBalance.toLocaleString('ja-JP')} CHIP`
      )

      await loadUsers(page)
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'CHIPの配布に失敗しました'
      )
    } finally {
      setBusy(false)
    }
  }

  async function deleteUser(user: AdminUser) {
    if (busy) return

    const confirmed = window.confirm(
      `${user.username} のアカウントを登録解除します。\nこの操作は取り消せません。\n\n本当に削除しますか？`
    )

    if (!confirmed) return

    setBusy(true)
    setMessage('')

    try {
      const result = await adminRequest<{
        success: boolean
        message: string
      }>(
        '/api/admin/users/delete',
        'POST',
        { userId: user.id }
      )

      setSelectedUserId('')
      setMessage(result.message)

      await loadUsers(page)
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : '登録解除に失敗しました'
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="admin-page">
      <header className="admin-header">
        <div>
          <p className="admin-eyebrow">MY CASINO</p>
          <h1>ADMIN PANEL</h1>
          <p>管理者専用ページ</p>
        </div>

        <button
          type="button"
          onClick={onBack}
        >
          マイページに戻る
        </button>
      </header>

      {message && (
        <p className="admin-message" role="status">
          {message}
        </p>
      )}

      <section className="admin-summary">
        <p>GENERAL USERS TOTAL CHIP</p>
        <h2>
          {totalChipBalance.toLocaleString('ja-JP')} CHIP
        </h2>
        <p>一般ユーザー全員の合計残高</p>
      </section>

      <section className="admin-grant-panel">
        <h2>CHIP DISTRIBUTION</h2>

        <p>配布先</p>

        <select
          value={selectedUserId}
          onChange={event => setSelectedUserId(event.target.value)}
          disabled={busy}
        >
          <option value="">ユーザーを選択してください</option>

          {users.map(user => (
            <option key={user.id} value={user.id}>
              {user.username}（{user.balance.toLocaleString('ja-JP')} CHIP）
            </option>
          ))}
        </select>

        <p>配布枚数</p>

        <input
          type="number"
          min="1"
          max="1000000000"
          step="1"
          value={amount}
          onChange={event => setAmount(event.target.value)}
          disabled={busy}
        />

        <button
          type="button"
          onClick={grantChips}
          disabled={busy || !selectedUserId}
        >
          {busy ? '処理中...' : 'CHIPを配布する'}
        </button>
      </section>

      <section className="admin-users-panel">
        <div className="admin-users-heading">
          <h2>USER MANAGEMENT</h2>
          
          <button
            type="button"
            onClick={onHistory}
          >
            📋 CHIP配布履歴
          </button>
          <button
            type="button"
            onClick={() => void loadUsers(page)}
            disabled={loading || busy}
          >
            一覧を更新
          </button>
        </div>

        <input
          type="search"
          placeholder="ユーザー名で検索"
          value={search}
          onChange={event => setSearch(event.target.value)}
        />

        {loading ? (
          <p>読み込み中...</p>
        ) : filteredUsers.length === 0 ? (
          <p>表示できるユーザーはいません。</p>
        ) : (
          <div className="admin-user-list">
            {filteredUsers.map(user => (
              <article
                className="admin-user-card"
                key={user.id}
              >
                <div>
                  <h3>{user.username}</h3>

                  <p>
                    {user.balance.toLocaleString('ja-JP')} CHIP
                  </p>

                  <small>
                    登録日：
                    {new Date(user.createdAt).toLocaleDateString('ja-JP')}
                  </small>
                </div>

                <div className="admin-user-actions">
                  <button
                    type="button"
                    onClick={() => setSelectedUserId(user.id)}
                    disabled={busy}
                  >
                    配布先に選択
                  </button>

                  <button
                    type="button"
                    className="admin-delete-button"
                    onClick={() => void deleteUser(user)}
                    disabled={busy}
                  >
                    登録解除
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        <div className="admin-pagination">
          <button
            type="button"
            disabled={page <= 1 || loading || busy}
            onClick={() => void loadUsers(page - 1)}
          >
            前のページ
          </button>

          <span>{page} ページ</span>

          <button
            type="button"
            disabled={!hasMore || loading || busy}
            onClick={() => void loadUsers(page + 1)}
          >
            次のページ
          </button>
        </div>
      </section>
    </main>
  )
}

export default AdminPage