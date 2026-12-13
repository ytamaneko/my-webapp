import Blackjack from './pages/Blackjack'
import PokerLobby from './pages/PokerLobby'
import Slots from './pages/Slots'
import AdminPage from './pages/AdminPage'
import AdminChipHistory from './pages/AdminChipHistory'
import { useEffect, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from './supabase'
import './App.css'
import {
  getCasinoSoundEnabled,
  setCasinoSoundEnabled,
} from './casinoSound'

type AccountType = 'user' | 'admin'

type ApiResult = {
  success?: boolean
  error?: string
  message?: string
  session?: {
    access_token: string
    refresh_token: string
  }
}

async function postApi(
  path: string,
  body: Record<string, string>
): Promise<ApiResult> {
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })

  const result = await response.json() as ApiResult

  if (!response.ok) {
    throw new Error(result.error || `HTTP ${response.status}`)
  }

  return result
}

function App() {
  const [user, setUser] = useState<User | null>(null)

  const [accountType, setAccountType] =
    useState<AccountType>('user')

  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const [isRegister, setIsRegister] = useState(false)

  const [message, setMessage] = useState('')

  const [menuOpen, setMenuOpen] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(
    () => getCasinoSoundEnabled()
  )

  function toggleCasinoSound() {
    const next = !soundEnabled
    setSoundEnabled(next)
    setCasinoSoundEnabled(next)
  }

  const [showPasswordChange, setShowPasswordChange] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [passwordChanging, setPasswordChanging] = useState(false)

  const [chipBalance, setChipBalance] = useState<number | null>(null)
  const [walletLoading, setWalletLoading] = useState(false)

  const [activeGame, setActiveGame] = useState<
    'home' | 'blackjack' | 'slots' | 'poker' | 'admin' | 'admin-history'
  >('home')
  

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null)
    })

    const { data } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setUser(session?.user ?? null)
      }
    )

    return () => data.subscription.unsubscribe()
  }, [])

async function loadWallet() {
  setWalletLoading(true)

  try {
    const { data, error } = await supabase.auth.getSession()

    if (error || !data.session) {
      throw new Error('ログイン情報を取得できません')
    }

    const response = await fetch('/api/casino/wallet', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${data.session.access_token}`,
      },
    })

    const result = await response.json()

    if (!response.ok) {
      throw new Error(result.error || '残高取得に失敗しました')
    }

    setChipBalance(Number(result.balance))
  } catch (error) {
    setChipBalance(null)

    setMessage(
      error instanceof Error
        ? error.message
        : 'チップ残高を取得できませんでした'
    )
  } finally {
    setWalletLoading(false)
  }
}

useEffect(() => {
  if (user) {
    loadWallet()
  } else {
    setChipBalance(null)
  }
}, [user])

  async function register() {
    try {
      const result = accountType === 'user'
        ? await postApi('/api/user/register', {
            username,
            password,
          })
        : await postApi('/api/admin/register', {
            email,
            password,
          })

      setMessage(
        result.message ?? '登録処理が完了しました'
      )

      setIsRegister(false)
      setPassword('')
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : '登録に失敗しました'
      )
    }
  }

  async function login() {
    try {
      const result = accountType === 'user'
        ? await postApi('/api/user/login', {
            username,
            password,
          })
        : await postApi('/api/admin/login', {
            email,
            password,
          })

      if (!result.session) {
        throw new Error('ログイン情報を取得できませんでした')
      }

      const { error } = await supabase.auth.setSession({
        access_token: result.session.access_token,
        refresh_token: result.session.refresh_token,
      })

      if (error) throw error

      setPassword('')
      setMessage('ログインしました')
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'ログインに失敗しました'
      )
    }
  }

  async function logout() {
    const { error } = await supabase.auth.signOut()

    if (error) {
      setMessage(error.message)
      return
    }
    setActiveGame('home')
    setMessage('ログアウトしました')
  }


  async function changePassword() {
    if (!currentPassword || !newPassword || !confirmNewPassword) {
      setMessage('すべての項目を入力してください')
      return
    }

    if (newPassword.length < 8 || newPassword.length > 72) {
      setMessage('新しいパスワードは8～72文字にしてください')
      return
    }

    if (newPassword !== confirmNewPassword) {
      setMessage('新しいパスワードが一致しません')
      return
    }

    if (currentPassword === newPassword) {
      setMessage('現在と異なるパスワードを設定してください')
      return
    }

    setPasswordChanging(true)

    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
        current_password: currentPassword,
      })

      if (error) {
        setMessage('パスワードを変更できませんでした：' + error.message)
        return
      }

      setCurrentPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
      setShowPasswordChange(false)

      setMessage('パスワードを変更しました！次回から新しいパスワードでログインしてください。')
    } catch {
      setMessage('パスワード変更中にエラーが発生しました')
    } finally {
      setPasswordChanging(false)
    }
  }

  const isAdmin = user?.app_metadata?.role === 'admin'

  return (
    <main className="container">
      {/* 画面右上のハンバーガーメニュー */}
      <div className="app-menu">
        <button
          type="button"
          className="app-menu-button"
          aria-label={menuOpen ? 'メニューを閉じる' : 'メニューを開く'}
          aria-expanded={menuOpen}
          aria-controls="app-side-menu"
          onClick={() => setMenuOpen(open => !open)}
        >
          <span aria-hidden="true">
            {menuOpen ? '×' : '☰'}
          </span>
        </button>

        {menuOpen && (
          <nav
            id="app-side-menu"
            className="app-menu-panel"
            aria-label="外部リンク"
          >
            <a
              href="https://paddock-racing.snugmule23.chatgpt.site/"
              target="_blank"
              rel="noopener noreferrer"
              className="app-menu-link"
              onClick={() => setMenuOpen(false)}
            >
              🐴ねこぜ競技場へ行く
            </a>

            <a
              href="https://after-hours-kakuto.snugmule23.chatgpt.site/"
              target="_blank"
              rel="noopener noreferrer"
              className="app-menu-link"
              onClick={() => setMenuOpen(false)}
            >
              🕹️筐体に100円入れる
            </a>
          </nav>
        )}
      </div>
      <h1>MY CASINO</h1>
        <button
        type="button"
        className="casino-sound-toggle"
        aria-pressed={soundEnabled}
        onClick={toggleCasinoSound}
      >
        {soundEnabled ? '🔊 効果音 ON' : '🔇 効果音 OFF'}
      </button>

      {user && (
        <section className="casino-wallet">
          <p>YOUR CHIP BALANCE</p>

          <h2>
            {walletLoading
              ? '読み込み中...'
              : chipBalance !== null
                ? `${chipBalance.toLocaleString('ja-JP')} CHIPS`
                : '残高を取得できません'}
          </h2>

          <button
            onClick={loadWallet}
            disabled={walletLoading}
          >
            残高を更新
          </button>
        </section>
      )}

      {message && <p>{message}</p>}

      {!user ? (
        <section>
          <h2>ログイン・会員登録</h2>

          <h3>アカウント種類</h3>

          <button
            onClick={() => {
              setAccountType('user')
              setMessage('')
            }}
          >
            一般ユーザー
          </button>

          <button
            onClick={() => {
              setAccountType('admin')
              setMessage('')
            }}
          >
            管理者
          </button>

          <h3>
            {accountType === 'user'
              ? '一般ユーザー'
              : '管理者'}
            {isRegister ? '新規登録' : 'ログイン'}
          </h3>

          {accountType === 'user' ? (
            <input
              placeholder="ユーザー名"
              value={username}
              onChange={e => setUsername(e.target.value)}
            />
          ) : (
            <input
              placeholder="管理者メールアドレス"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          )}

          <input
            placeholder="パスワード（8文字以上）"
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
          />

          <button onClick={login}>
            ログイン
          </button>

          <button onClick={register}>
            新規登録
          </button>

          <button
            onClick={() => {
              setIsRegister(!isRegister)
              setPassword('')
              setMessage('')
            }}
          >
            {isRegister
              ? 'ログイン画面に戻る'
              : '新規登録へ切り替え'}
          </button>

          {accountType === 'user' && (
            <p>
              ユーザー名は3～30文字です。
              英数字、日本語、_、- が使えます。
            </p>
          )}

          {accountType === 'admin' && (
            <p>
              管理者登録には許可されたメールアドレスが必要です。
              登録後、メール確認を行ってください。
            </p>
          )}
        </section>
      ) : activeGame === 'admin-history' ? (
        <AdminChipHistory
          onBack={() => setActiveGame('admin')}
        />
      ) : activeGame === 'admin' ? (
        <AdminPage
          onBack={() => setActiveGame('home')}
          onHistory={() => setActiveGame('admin-history')}
        />
      ) : activeGame === 'blackjack' ? (
              <Blackjack
          onBack={() => setActiveGame('home')}
          onBalanceChange={setChipBalance}
        />
      ) : activeGame === 'slots' ? (
        <Slots
          onBack={() => setActiveGame('home')}
          onBalanceChange={setChipBalance}
        />
      ) :activeGame === 'poker' ? (
        <PokerLobby
          onBack={() => setActiveGame('home')}
          onBalanceChange={setChipBalance}
        />
      ) : (
        <section>
          <h2>マイページ</h2>

          <p>
            {isAdmin ? '管理者' : '一般ユーザー'}
          </p>

          <p>
            {isAdmin
              ? user.email
              : user.user_metadata?.username}
          </p>

          <h2>CASINO GAMES</h2>
          {isAdmin && (
          <button
            type="button"
            onClick={() => setActiveGame('admin')}
          >
            🛠 管理者ページ
          </button>
          )}
          <button
            type="button"
            onClick={() => setActiveGame('blackjack')}
          >
            🃏 ブラックジャックを遊ぶ
          </button>

          <button
            type="button"
            onClick={() => setActiveGame('slots')}
          >
            🎰 スロットを遊ぶ
          </button>
          <button
            onClick={() => setActiveGame('poker')}
          >
            ♠️ テキサスホールデム
          </button>

          <button onClick={logout}>
            ログアウト
          </button>

          {/* パスワード変更ボタン */}
          <button
            type="button"
            onClick={() => {
              setShowPasswordChange(open => !open)
              setMessage('')
            }}
          >
            {showPasswordChange
              ? 'パスワード変更を閉じる'
              : 'パスワードを変更する'}
          </button>

          {/* パスワード変更画面 */}
          {showPasswordChange && (
            <section className="password-change-panel">
              <h2>パスワード変更</h2>

              <p>現在のパスワードと新しいパスワードを入力してください。</p>

              <input
                type="password"
                autoComplete="current-password"
                placeholder="現在のパスワード"
                value={currentPassword}
                onChange={e => setCurrentPassword(e.target.value)}
              />

              <input
                type="password"
                autoComplete="new-password"
                placeholder="新しいパスワード（8文字以上）"
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
              />

              <input
                type="password"
                autoComplete="new-password"
                placeholder="新しいパスワード（確認）"
                value={confirmNewPassword}
                onChange={e => setConfirmNewPassword(e.target.value)}
              />

              <button
                type="button"
                onClick={changePassword}
                disabled={passwordChanging}
              >
                {passwordChanging
                  ? '変更中...'
                  : 'パスワードを変更する'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowPasswordChange(false)
                  setCurrentPassword('')
                  setNewPassword('')
                  setConfirmNewPassword('')
                }}
              >
                キャンセル
              </button>
            </section>
          )}
              
          
        </section>
      )}
    </main>
  )
}

export default App
