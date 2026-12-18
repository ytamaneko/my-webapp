
import { createClient } from '@supabase/supabase-js'

type Env = {
  SUPABASE_URL: string
  SUPABASE_PUBLISHABLE_KEY: string
  SUPABASE_SECRET_KEY: string
  ADMIN_EMAILS: string
  APP_ORIGIN: string
}

const json = (data: unknown, status = 200) => {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

function createSupabaseClients(env: Env) {
  const options = {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  }

  return {
    admin: createClient(
      env.SUPABASE_URL,
      env.SUPABASE_SECRET_KEY,
      options
    ),

    public: createClient(
      env.SUPABASE_URL,
      env.SUPABASE_PUBLISHABLE_KEY,
      options
    ),
  }
}

function normalizeUsername(value: unknown): string | null {
  if (typeof value !== 'string') return null

  const username = value.trim().toLowerCase()

  if (!/^[\p{L}\p{N}_-]{3,30}$/u.test(username)) {
    return null
  }

  return username
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null

  const email = value.trim().toLowerCase()

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return null
  }

  return email
}

function isAllowedAdmin(email: string, env: Env): boolean {
  const allowed = env.ADMIN_EMAILS
    .split(',')
    .map(value => value.trim().toLowerCase())
    .filter(Boolean)

  return allowed.includes(email)
}

function validPassword(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 8 &&
    value.length <= 72
  )
}

async function readBody(request: Request) {
  try {
    return await request.json() as Record<string, unknown>
  } catch {
    return null
  }
}

async function registerUser(
  request: Request,
  env: Env
) {
  const body = await readBody(request)

  if (!body) {
    return json({ error: '入力内容が不正です' }, 400)
  }

  const username = normalizeUsername(body.username)
  const password = body.password

  if (!username || !validPassword(password)) {
    return json({
      error: 'ユーザー名は3～30文字、パスワードは8文字以上72文字以下にしてください',
    }, 400)
  }

  const { admin } = createSupabaseClients(env)

  // ユーザー名の重複確認
  const { data: existing, error: lookupError } =
    await admin
      .from('profiles')
      .select('id')
      .eq('username', username)
      .maybeSingle()

  if (lookupError) {
    return json({
      error: 'ユーザー情報を確認できませんでした',
    }, 500)
  }

  if (existing) {
    return json({
      error: 'このユーザー名は使用されています',
    }, 409)
  }

  // 内部メールアドレス生成
  const authEmail =
    `user-${crypto.randomUUID()}@users.example.com`

  // Authユーザー作成
  const { data: created, error: createError } =
    await admin.auth.admin.createUser({
      email: authEmail,
      password,
      email_confirm: true,
      app_metadata: {
        role: 'user',
      },
      user_metadata: {
        username,
      },
    })

  if (createError || !created.user) {
    return json({
      error: 'ユーザーを登録できませんでした',
    }, 400)
  }

  // profiles登録
  const { error: profileError } =
    await admin
      .from('profiles')
      .insert({
        id: created.user.id,
        username,
        auth_email: authEmail,
      })

  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id)

    if (profileError.code === '23505') {
      return json({
        error: 'このユーザー名は使用されています',
      }, 409)
    }

    return json({
      error: 'プロフィールを登録できませんでした',
    }, 500)
  }

  // =====================================
  // 新規登録ボーナス5,000 CHIP
  // =====================================

  const {
    data: walletCreated,
    error: walletError,
  } = await admin.rpc(
    'casino_register_user_wallet',
    {
      p_user_id: created.user.id,
    }
  )

  if (walletError || walletCreated !== true) {
    console.error('signup wallet creation failed:', {
      code: walletError?.code,
      message: walletError?.message,
      walletCreated,
    })

    // ボーナス付与に失敗した場合は登録を取り消す
    const { error: profileDeleteError } =
      await admin
        .from('profiles')
        .delete()
        .eq('id', created.user.id)

    if (profileDeleteError) {
      console.error(
        'signup profile cleanup failed:',
        profileDeleteError.message
      )
    }

    const { error: authDeleteError } =
      await admin.auth.admin.deleteUser(created.user.id)

    if (authDeleteError) {
      console.error(
        'signup auth cleanup failed:',
        authDeleteError.message
      )
    }

    return json({
      error: '新規登録ボーナスの付与に失敗しました。再度登録してください。',
    }, 500)
  }

  return json({
    success: true,
    message: '登録しました。5,000 CHIPをプレゼントしました！ユーザー名とパスワードでログインしてください。',
  })
}

async function loginUser(
  request: Request,
  env: Env
) {
  const body = await readBody(request)
  if (!body) return json({ error: '入力内容が不正です' }, 400)

  const username = normalizeUsername(body.username)
  const password = body.password

  if (!username || !validPassword(password)) {
    return json({ error: 'ユーザー名またはパスワードが違います' }, 401)
  }

  const { admin, public: publicClient } =
    createSupabaseClients(env)

  // ユーザー名から内部メールアドレスを取得
  const { data: profile, error: profileError } =
    await admin
      .from('profiles')
      .select('id, auth_email')
      .eq('username', username)
      .maybeSingle()

if (profileError) {
  console.error('profiles lookup failed:', {
    code: profileError.code,
    message: profileError.message,
    details: profileError.details,
    hint: profileError.hint,
  })

  return json({
    error: 'プロフィール情報を取得できませんでした',
  }, 500)
}

if (!profile?.auth_email) {
  return json({
    error: 'ユーザー名またはパスワードが違います',
  }, 401)
}

  // Supabase Authでログイン
  const { data, error } =
    await publicClient.auth.signInWithPassword({
      email: profile.auth_email,
      password,
    })

  if (error || !data.session) {
    return json({
      error: 'ユーザー名またはパスワードが違います',
    }, 401)
  }

  // =====================================
  // 平日初回ログインボーナス10,000 CHIP
  // 土日はSQL関数側で配布対象外と判定
  // =====================================

  const {
    data: loginBonus,
    error: bonusError,
  } = await admin.rpc(
    'casino_weekday_login_bonus',
    {
      p_user_id: profile.id,
    }
  )

  if (bonusError) {
    console.error('weekday login bonus failed:', {
      code: bonusError.code,
      message: bonusError.message,
    })
  }

  return json({
    success: true,
    session: data.session,
    user: {
      id: profile.id,
      username,
      role: 'user',
    },
    loginBonus: bonusError ? null : loginBonus,
  })




}

async function registerAdmin(
  request: Request,
  env: Env
) {
  const body = await readBody(request)
  if (!body) return json({ error: '入力内容が不正です' }, 400)

  const email = normalizeEmail(body.email)
  const password = body.password

  if (!email || !validPassword(password)) {
    return json({ error: 'メールアドレスまたはパスワードが不正です' }, 400)
  }

  if (!isAllowedAdmin(email, env)) {
    return json({ error: 'このメールアドレスは管理者登録できません' }, 403)
  }

  const { admin, public: publicClient } =
    createSupabaseClients(env)

  // メール確認を利用した通常のSupabase登録
  const { data, error } =
    await publicClient.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: env.APP_ORIGIN,
        data: {
          account_type: 'admin',
        },
      },
    })

  if (error) {
    return json({
      error: '管理者登録を処理できませんでした',
    }, 400)
  }

  // メール確認が無効な設定では登録を取り消す
  if (data.session && data.user) {
    await admin.auth.admin.deleteUser(data.user.id)

    return json({
      error: 'Supabaseのメール確認を有効にしてください',
    }, 500)
  }

  return json({
    success: true,
    message: '確認メールを送信しました。メール内のリンクを開いてください。',
  })
}

async function loginAdmin(
  request: Request,
  env: Env
) {
  const body = await readBody(request)
  if (!body) return json({ error: '入力内容が不正です' }, 400)

  const email = normalizeEmail(body.email)
  const password = body.password

  if (!email || !validPassword(password)) {
    return json({ error: 'メールアドレスまたはパスワードが違います' }, 401)
  }

  if (!isAllowedAdmin(email, env)) {
    return json({ error: '管理者としてログインできません' }, 403)
  }

  const { admin, public: publicClient } =
    createSupabaseClients(env)

  // メールアドレスとパスワードでログイン
  const { data, error } =
    await publicClient.auth.signInWithPassword({
      email,
      password,
    })

  if (error || !data.user || !data.session) {
    return json({
      error: 'ログインできません。パスワードとメール確認を確認してください。',
    }, 401)
  }

  if (!data.user.email_confirmed_at) {
    return json({ error: 'メール確認が完了していません' }, 403)
  }

  // サーバー側で管理者権限を設定
  const { error: updateError } =
    await admin.auth.admin.updateUserById(
      data.user.id,
      {
        app_metadata: {
          ...(data.user.app_metadata ?? {}),
          role: 'admin',
        },
      }
    )

  if (updateError) {
    return json({ error: '管理者権限を設定できませんでした' }, 500)
  }

  // 更新した権限を含む新しいJWTを取得
  const { data: refreshed, error: refreshError } =
    await publicClient.auth.refreshSession({
      refresh_token: data.session.refresh_token,
    })

  if (refreshError || !refreshed.session) {
    return json({ error: 'ログイン情報を更新できませんでした' }, 500)
  }

  return json({
    success: true,
    session: refreshed.session,
    user: {
      id: data.user.id,
      email,
      role: 'admin',
    },
  })
}

async function getCasinoWallet(
  request: Request,
  env: Env
) {
  const authorization = request.headers.get('Authorization')
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]

  if (!token) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const { admin, public: publicClient } =
    createSupabaseClients(env)

  const { data, error: authError } =
    await publicClient.auth.getUser(token)

  if (authError || !data.user) {
    return json({ error: '認証情報が無効です' }, 401)
  }

  const { data: wallet, error: walletError } =
    await admin
      .from('casino_wallets')
      .select('balance, slot_free_spins, slot_replay_bet')
      .eq('user_id', data.user.id)
      .maybeSingle()

  if (walletError) {
    console.error('wallet lookup failed:', {
      code: walletError.code,
      message: walletError.message,
    })

    return json({ error: 'チップ残高を取得できませんでした' }, 500)
  }

  if (!wallet) {
    return json({ error: 'チップ口座が見つかりません' }, 404)
  }

  return json({
    success: true,
    balance: Number(wallet.balance),
    slotFreeSpins: Number(wallet.slot_free_spins ?? 0),
    slotReplayBet:
      wallet.slot_replay_bet == null
        ? null
        : Number(wallet.slot_replay_bet),
    username: data.user.user_metadata?.username ?? null,
    role: data.user.app_metadata?.role ?? 'user',
  })
}

// =====================================
// 管理者認証
// =====================================

async function authenticateAdminRequest(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return {
      auth: null,
      response: json({ error: 'ログインが必要です' }, 401),
    }
  }

  const email = auth.user.email ?? ''

  if (
    auth.user.app_metadata?.role !== 'admin' ||
    !isAllowedAdmin(email, env)
  ) {
    return {
      auth: null,
      response: json({ error: '管理者権限が必要です' }, 403),
    }
  }

  return {
    auth,
    response: null,
  }
}


// =====================================
// 管理者：一般ユーザー一覧
// =====================================

async function getAdminUsers(
  request: Request,
  env: Env
) {
  const { auth, response } =
    await authenticateAdminRequest(request, env)

  if (response || !auth) return response!

  const url = new URL(request.url)
  const requestedPage = Number(url.searchParams.get('page') ?? 1)

  if (
    !Number.isSafeInteger(requestedPage) ||
    requestedPage < 1 ||
    requestedPage > 10000
  ) {
    return json({ error: 'ページ番号が不正です' }, 400)
  }

  const { data: userPage, error: listError } =
    await auth.admin.auth.admin.listUsers({
      page: requestedPage,
      perPage: 100,
    })

  if (listError) {
    console.error('admin user list failed:', listError.message)
    return json({ error: 'ユーザー一覧を取得できませんでした' }, 500)
  }

  // 一般ユーザーだけを対象にする
  const generalUsers = userPage.users.filter(
    user => user.app_metadata?.role === 'user'
  )

  const userIds = generalUsers.map(user => user.id)

  let profiles: Array<{
    id: string
    username: string
  }> = []

  let wallets: Array<{
    user_id: string
    balance: number
  }> = []

  if (userIds.length > 0) {
    const [profileResult, walletResult] = await Promise.all([
      auth.admin
        .from('profiles')
        .select('id, username')
        .in('id', userIds),

      auth.admin
        .from('casino_wallets')
        .select('user_id, balance')
        .in('user_id', userIds),
    ])

    if (profileResult.error || walletResult.error) {
      console.error('admin user details failed:', {
        profile: profileResult.error?.message,
        wallet: walletResult.error?.message,
      })

      return json({
        error: 'ユーザー詳細を取得できませんでした',
      }, 500)
    }

    profiles = profileResult.data ?? []
    wallets = walletResult.data ?? []
  }

  const usernameMap = new Map(
    profiles.map(profile => [profile.id, profile.username])
  )

  const walletMap = new Map(
    wallets.map(wallet => [
      wallet.user_id,
      Number(wallet.balance),
    ])
  )

  // 全一般ユーザーの残高合計
  const { data: totalData, error: totalError } =
    await auth.admin.rpc(
      'casino_admin_get_user_chip_total',
      {
        p_actor_user_id: auth.user.id,
      }
    )

  if (totalError) {
    console.error('admin chip total failed:', totalError.message)
    return json({ error: 'CHIP総残高を取得できませんでした' }, 500)
  }

  return json({
    success: true,

    users: generalUsers.map(user => ({
      id: user.id,
      username: usernameMap.get(user.id) ?? 'ユーザー名なし',
      balance: walletMap.get(user.id) ?? 0,
      createdAt: user.created_at,
    })),

    page: requestedPage,
    hasMore: userPage.nextPage !== null,
    totalChipBalance: Number(totalData ?? 0),
  })
}


// =====================================
// 管理者：CHIP配布
// =====================================

async function adminGrantChips(
  request: Request,
  env: Env
) {
  const { auth, response } =
    await authenticateAdminRequest(request, env)

  if (response || !auth) return response!

  const body = await readBody(request)

  if (
    !body ||
    typeof body.userId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.userId)
  ) {
    return json({ error: '配布先ユーザーが不正です' }, 400)
  }

  if (
    typeof body.amount !== 'number' ||
    !Number.isSafeInteger(body.amount) ||
    body.amount < 1 ||
    body.amount > 1000000000
  ) {
    return json({
      error: '配布枚数は1～1,000,000,000 CHIPで指定してください',
    }, 400)
  }

  const { data, error } = await auth.admin.rpc(
    'casino_admin_grant_chips',
    {
      p_actor_user_id: auth.user.id,
      p_target_user_id: body.userId,
      p_amount: body.amount,
    }
  )

  if (error) {
    console.error('admin grant chips failed:', {
      code: error.code,
      message: error.message,
    })

    if (error.message.includes('TARGET_NOT_GENERAL_USER')) {
      return json({ error: '配布先は一般ユーザーを指定してください' }, 400)
    }

    if (error.message.includes('INVALID_AMOUNT')) {
      return json({ error: '配布枚数が不正です' }, 400)
    }

    return json({ error: 'CHIPの配布に失敗しました' }, 500)
  }

  return json({
    success: true,
    newBalance: Number(data),
    message: `${body.amount.toLocaleString('ja-JP')} CHIPを配布しました`,
  })
}


// =====================================
// 管理者：一般ユーザー登録解除
// =====================================

async function adminDeleteUser(
  request: Request,
  env: Env
) {
  const { auth, response } =
    await authenticateAdminRequest(request, env)

  if (response || !auth) return response!

  const body = await readBody(request)

  if (
    !body ||
    typeof body.userId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.userId)
  ) {
    return json({ error: 'ユーザーIDが不正です' }, 400)
  }

  const targetId = body.userId

  if (targetId === auth.user.id) {
    return json({ error: '自分自身は登録解除できません' }, 400)
  }

  const { data: targetResult, error: targetError } =
    await auth.admin.auth.admin.getUserById(targetId)

  if (targetError || !targetResult.user) {
    return json({ error: 'ユーザーが見つかりません' }, 404)
  }

  if (targetResult.user.app_metadata?.role !== 'user') {
    return json({
      error: '一般ユーザー以外は登録解除できません',
    }, 403)
  }

  // ポーカー参加中のユーザーは先にテーブルを退出する
  const { data: pokerSeats, error: pokerError } =
    await auth.admin
      .from('casino_poker_players')
      .select('table_id')
      .eq('user_id', targetId)
      .limit(1)

  if (pokerError) {
    return json({ error: 'ポーカー参加状況を確認できません' }, 500)
  }

  if (pokerSeats && pokerSeats.length > 0) {
    return json({
      error: 'ポーカーテーブルから退出してから登録解除してください',
    }, 409)
  }

  // 進行中のブラックジャックがある場合も停止
  const { data: blackjackGames, error: blackjackError } =
    await auth.admin
      .from('casino_blackjack_games')
      .select('id')
      .eq('user_id', targetId)
      .eq('status', 'active')
      .limit(1)

  if (blackjackError) {
    return json({ error: 'ゲーム状況を確認できません' }, 500)
  }

  if (blackjackGames && blackjackGames.length > 0) {
    return json({
      error: '進行中のブラックジャックを終了してから登録解除してください',
    }, 409)
  }

  // Supabase Authから一般ユーザーを削除
  const { error: deleteError } =
    await auth.admin.auth.admin.deleteUser(targetId)

  if (deleteError) {
    console.error('admin delete user failed:', {
      code: deleteError.code,
      message: deleteError.message,
    })

    return json({
      error: '登録解除に失敗しました。関連データやStorageの所有物を確認してください。',
    }, 409)
  }

  return json({
    success: true,
    message: '一般ユーザーの登録を解除しました',
  })
}

// =====================================
// 管理者：CHIP配布履歴
// =====================================

async function getAdminChipHistory(
  request: Request,
  env: Env
) {
  const { auth, response } =
    await authenticateAdminRequest(request, env)

  if (response || !auth) return response!

  const url = new URL(request.url)
  const page = Number(url.searchParams.get('page') ?? 1)
  const pageSize = 50

  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 10000
  ) {
    return json({ error: 'ページ番号が不正です' }, 400)
  }

  const from = (page - 1) * pageSize
  const to = from + pageSize - 1

  const { data: rows, error, count } = await auth.admin
    .from('casino_chip_ledger')
    .select(`
      id,
      user_id,
      actor_user_id,
      amount,
      transaction_type,
      details,
      created_at
    `, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, to)

  if (error) {
    console.error('admin chip history failed:', {
      code: error.code,
      message: error.message,
    })

    return json({
      error: 'CHIP配布履歴を取得できませんでした',
    }, 500)
  }

  const historyRows = rows ?? []

  // 配布先と実行者のユーザー名をまとめて取得
  const userIds = [
    ...new Set(
      historyRows.flatMap(row => [
        row.user_id,
        ...(row.actor_user_id ? [row.actor_user_id] : []),
      ])
    ),
  ]

  let usernameMap = new Map<string, string>()

  if (userIds.length > 0) {
    const { data: profiles, error: profileError } =
      await auth.admin
        .from('profiles')
        .select('id, username')
        .in('id', userIds)

    if (profileError) {
      console.error('admin history profiles failed:', profileError.message)

      return json({
        error: '履歴のユーザー情報を取得できませんでした',
      }, 500)
    }

    usernameMap = new Map(
      (profiles ?? []).map(profile => [
        profile.id,
        profile.username,
      ])
    )
  }

  return json({
    success: true,
    page,
    pageSize,
    total: count ?? 0,
    hasMore: from + historyRows.length < (count ?? 0),

    history: historyRows.map(row => ({
      id: String(row.id),
      userId: row.user_id,
      username:
        usernameMap.get(row.user_id) ?? '削除済みユーザー',
      actorUserId: row.actor_user_id,
      actorUsername: row.actor_user_id
        ? usernameMap.get(row.actor_user_id) ?? '削除済みユーザー'
        : null,
      amount: Number(row.amount),
      transactionType: row.transaction_type,
      details: row.details,
      createdAt: row.created_at,
    })),
  })
}


type BlackjackCard = {
  rank: string
  suit: string
}

type BlackjackResult = {
  result: string
  payout: number
}

// 暗号学的に安全な整数乱数
function secureRandomInt(maxExclusive: number): number {
  const range = 0x100000000
  const limit = Math.floor(range / maxExclusive) * maxExclusive
  const buffer = new Uint32Array(1)

  let value: number

  do {
    crypto.getRandomValues(buffer)
    value = buffer[0]
  } while (value >= limit)

  return value % maxExclusive
}

// 52枚のカードを生成してシャッフル
function createBlackjackDeck(): BlackjackCard[] {
  const suits = ['hearts', 'diamonds', 'clubs', 'spades']
  const ranks = [
    'A', '2', '3', '4', '5', '6', '7',
    '8', '9', '10', 'J', 'Q', 'K',
  ]

  const deck: BlackjackCard[] = []

  for (const suit of suits) {
    for (const rank of ranks) {
      deck.push({ rank, suit })
    }
  }

  for (let i = deck.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1)
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }

  return deck
}

// 手札の合計点
function blackjackScore(cards: BlackjackCard[]): number {
  let total = 0
  let aces = 0

  for (const card of cards) {
    if (card.rank === 'A') {
      total += 11
      aces++
    } else if (['K', 'Q', 'J'].includes(card.rank)) {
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

function isBlackjack(cards: BlackjackCard[]): boolean {
  return cards.length === 2 && blackjackScore(cards) === 21
}

// ディーラーは17以上でSTAND
function playDealer(
  dealerCards: BlackjackCard[],
  deck: BlackjackCard[]
): void {
  while (blackjackScore(dealerCards) < 17) {
    const nextCard = deck.pop()

    if (!nextCard) {
      throw new Error('DECK_EMPTY')
    }

    dealerCards.push(nextCard)
  }
}

// 通常勝負の精算
function resolveBlackjack(
  playerCards: BlackjackCard[],
  dealerCards: BlackjackCard[],
  bet: number
): BlackjackResult {
  const playerScore = blackjackScore(playerCards)
  const dealerScore = blackjackScore(dealerCards)

  if (playerScore > 21) {
    return { result: 'player_bust', payout: 0 }
  }

  if (dealerScore > 21) {
    return { result: 'dealer_bust', payout: bet * 2 }
  }

  if (playerScore > dealerScore) {
    return { result: 'player_win', payout: bet * 2 }
  }

  if (playerScore < dealerScore) {
    return { result: 'dealer_win', payout: 0 }
  }

  return { result: 'push', payout: bet }
}

// =====================================
// ブラックジャック：スプリット用の手札管理
// =====================================

type BlackjackHandStatus =
  | 'active'
  | 'pending'
  | 'stood'
  | 'bust'

type BlackjackHand = {
  cards: BlackjackCard[]
  bet: number
  splitAces: boolean
  status: BlackjackHandStatus
  result?: string | null
  payout?: number
}

// 古いゲームデータにも対応して手札を読み込む
function getBlackjackHands(game: {
  player_hands: unknown
  player_cards: unknown
  bet: unknown
}): BlackjackHand[] {
  const savedHands = game.player_hands

  if (!Array.isArray(savedHands) || savedHands.length === 0) {
    return [{
      cards: Array.isArray(game.player_cards)
        ? game.player_cards as BlackjackCard[]
        : [],
      bet: Number(game.bet),
      splitAces: false,
      status: 'active',
      result: null,
      payout: 0,
    }]
  }

  return savedHands.map((value) => {
    const hand = value as Record<string, unknown>

    const validStatus = [
      'active',
      'pending',
      'stood',
      'bust',
    ].includes(String(hand.status))
      ? hand.status as BlackjackHandStatus
      : 'active'

    return {
      cards: Array.isArray(hand.cards)
        ? hand.cards as BlackjackCard[]
        : [],
      bet: Number(hand.bet),
      splitAces: hand.splitAces === true,
      status: validStatus,
      result: typeof hand.result === 'string'
        ? hand.result
        : null,
      payout: Number(hand.payout ?? 0),
    }
  })
}

// スプリットできるカードの価値を判定
function blackjackSplitValue(card: BlackjackCard): string {
  if (card.rank === 'A') return 'A'

  if (['10', 'J', 'Q', 'K'].includes(card.rank)) {
    return '10'
  }

  return card.rank
}

// 次の手札をアクティブにする
function activateNextBlackjackHand(
  hands: BlackjackHand[],
  currentIndex: number
): number {
  for (
    let index = currentIndex + 1;
    index < hands.length;
    index++
  ) {
    const hand = hands[index]

    if (hand.status !== 'pending') continue

    const score = blackjackScore(hand.cards)

    // 21を超えていたらバースト
    if (score > 21) {
      hand.status = 'bust'
      hand.result = 'player_bust'
      hand.payout = 0
      continue
    }

    // 21なら自動的にSTAND
    if (score === 21) {
      hand.status = 'stood'
      continue
    }

    hand.status = 'active'
    return index
  }

  return -1
}

// 山札から1枚引く
function drawBlackjackCard(
  deck: BlackjackCard[]
): BlackjackCard | null {
  return deck.pop() ?? null
}
// Bearer Tokenによる本人確認
async function authenticateBlackjackRequest(
  request: Request,
  env: Env
) {
  const token = request.headers
    .get('Authorization')
    ?.match(/^Bearer\s+(.+)$/i)?.[1]

  if (!token) return null

  const clients = createSupabaseClients(env)

  const { data, error } =
    await clients.public.auth.getUser(token)

  if (error || !data.user) return null

  return {
    user: data.user,
    admin: clients.admin,
  }
}

async function getCurrentBlackjack(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const { data: game, error } = await auth.admin
    .from('casino_blackjack_games')
    .select('*')
    .eq('user_id', auth.user.id)
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('current blackjack lookup failed:', {
      code: error.code,
      message: error.message,
    })

    return json({
      error: 'ゲーム情報を取得できませんでした',
    }, 500)
  }

  if (!game) {
    return json({
      success: true,
      current: null,
    })
  }

  const hands = getBlackjackHands(game)

  const savedIndex = Number(game.active_hand_index)

  const activeHandIndex =
    savedIndex >= 0 && savedIndex < hands.length
      ? savedIndex
      : hands.findIndex(hand => hand.status === 'active')

  const visibleIndex = activeHandIndex >= 0
    ? activeHandIndex
    : 0

  const visibleHand = hands[visibleIndex]
  const dealerCards = game.dealer_cards as BlackjackCard[]

  return json({
    success: true,
    current: {
      gameId: game.id,
      bet: Number(game.bet),
      status: 'active',
      result: null,
      payout: 0,

      playerCards: visibleHand.cards,
      playerScore: blackjackScore(visibleHand.cards),

      playerHands: hands.map(hand => ({
        ...hand,
        score: blackjackScore(hand.cards),
      })),

      activeHandIndex,
      isSplit: Boolean(game.is_split),

      dealerCards: [dealerCards[0]],
      dealerHoleCardHidden: true,
    },
  })
}

// ゲーム開始
// =====================================
// ブラックジャック開始：スプリット対応
// =====================================

async function startBlackjack(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const body = await readBody(request)

  if (!body) {
    return json({ error: '入力内容が不正です' }, 400)
  }

  const bet = body.bet

  if (
    typeof bet !== 'number' ||
    !Number.isInteger(bet) ||
    bet < 100 ||
    bet > 1000 ||
    bet % 100 !== 0
  ) {
    return json({
      error: 'ベットは100～1000チップ、100チップ単位で指定してください',
    }, 400)
  }

  const deck = createBlackjackDeck()

  // プレイヤーとディーラーに2枚ずつ配る
  const playerCards = [
    deck.pop()!,
    deck.pop()!,
  ]

  const dealerCards = [
    deck.pop()!,
    deck.pop()!,
  ]

  const playerNatural = isBlackjack(playerCards)
  const dealerNatural = isBlackjack(dealerCards)

  let status: 'active' | 'settled' = 'active'
  let result: string | null = null
  let payout = 0

  // 初期ブラックジャックの判定
  if (playerNatural && dealerNatural) {
    status = 'settled'
    result = 'push'
    payout = bet
  } else if (playerNatural) {
    status = 'settled'
    result = 'blackjack'
    payout = bet * 2.5
  } else if (dealerNatural) {
    status = 'settled'
    result = 'dealer_blackjack'
    payout = 0
  }

  const playerHand: BlackjackHand = {
    cards: playerCards,
    bet,
    splitAces: false,
    status: status === 'active' ? 'active' : 'stood',
    result,
    payout,
  }

  const playerHands: BlackjackHand[] = [playerHand]
  const activeHandIndex = status === 'active' ? 0 : -1

  // 新しいDB関数でゲーム開始
  const { data, error } = await auth.admin.rpc(
    'casino_blackjack_start_v2',
    {
      p_user_id: auth.user.id,
      p_bet: bet,
      p_player_cards: playerCards,
      p_dealer_cards: dealerCards,
      p_remaining_deck: deck,
      p_player_hands: playerHands,
      p_active_hand_index: activeHandIndex,
      p_is_split: false,
      p_status: status,
      p_result: result,
      p_payout: payout,
    }
  )

  if (error || !data) {
    const message = error?.message ?? ''

    if (message.includes('INSUFFICIENT_CHIPS')) {
      return json({ error: 'チップが不足しています' }, 400)
    }

    console.error('blackjack start failed:', {
      code: error?.code,
      message,
    })

    return json({
      error: 'ゲームを開始できませんでした',
    }, 500)
  }

  return json({
    success: true,
    gameId: data.game_id,
    bet,
    status,
    result,
    payout,
    balance: data.balance,

    playerCards,
    playerScore: blackjackScore(playerCards),

    playerHands: playerHands.map(hand => ({
      ...hand,
      score: blackjackScore(hand.cards),
    })),

    activeHandIndex,
    isSplit: false,

    dealerCards: status === 'settled'
      ? dealerCards
      : [dealerCards[0]],

    dealerHoleCardHidden: status === 'active',
  })
}

// HIT・STAND・DOUBLE
// =====================================
// ブラックジャック操作：HIT / STAND / DOUBLE / SPLIT
// =====================================

async function blackjackAction(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const body = await readBody(request)

  if (
    !body ||
    typeof body.gameId !== 'string' ||
    !['hit', 'stand', 'double', 'split'].includes(
      String(body.action)
    )
  ) {
    return json({ error: '操作内容が不正です' }, 400)
  }

  // ゲームを取得
  const { data: game, error: loadError } =
    await auth.admin
      .from('casino_blackjack_games')
      .select('*')
      .eq('id', body.gameId)
      .eq('user_id', auth.user.id)
      .maybeSingle()

  if (loadError) {
    console.error('blackjack game lookup failed:', {
      code: loadError.code,
      message: loadError.message,
    })

    return json({
      error: 'ゲーム情報を取得できませんでした',
    }, 500)
  }

  if (!game) {
    return json({ error: 'ゲームが見つかりません' }, 404)
  }

  if (game.status !== 'active') {
    return json({
      error: 'このゲームは終了しています',
    }, 409)
  }

  const hands = getBlackjackHands(game)

  const dealerCards = [
    ...(game.dealer_cards as BlackjackCard[]),
  ]

  const deck = [
    ...(game.remaining_deck as BlackjackCard[]),
  ]

  const action = String(body.action)

  let activeHandIndex = Number(game.active_hand_index)

  if (
    !Number.isInteger(activeHandIndex) ||
    activeHandIndex < 0 ||
    activeHandIndex >= hands.length
  ) {
    activeHandIndex = hands.findIndex(
      hand => hand.status === 'active'
    )
  }

  const activeHand = hands[activeHandIndex]

  if (
    !activeHand ||
    activeHand.status !== 'active'
  ) {
    return json({
      error: '操作できる手札がありません。再読み込みしてください。',
    }, 409)
  }

  let additionalBet = 0
  let additionalBetReason: string | null = null

  // =====================================
  // SPLIT
  // =====================================

  if (action === 'split') {

    // 1回だけスプリット可能
    if (
      hands.length !== 1 ||
      Boolean(game.is_split) ||
      activeHand.cards.length !== 2
    ) {
      return json({
        error: 'スプリットは最初の2枚のときだけ使用できます',
      }, 400)
    }

    const firstCard = activeHand.cards[0]
    const secondCard = activeHand.cards[1]

    // 同じ価値のカードか確認
    if (
      blackjackSplitValue(firstCard) !==
      blackjackSplitValue(secondCard)
    ) {
      return json({
        error: '同じ価値のカード2枚のときだけスプリットできます',
      }, 400)
    }

    if (deck.length < 2) {
      return json({
        error: 'カードが不足しています',
      }, 500)
    }

    // 元のベットと同じ額を追加
    additionalBet = activeHand.bet
    additionalBetReason = 'split'

    const isAceSplit =
      firstCard.rank === 'A' &&
      secondCard.rank === 'A'

    const firstDraw = drawBlackjackCard(deck)
    const secondDraw = drawBlackjackCard(deck)

    if (!firstDraw || !secondDraw) {
      return json({
        error: 'カードが不足しています',
      }, 500)
    }

    // 2つの手札に分ける
    const firstHand: BlackjackHand = {
      cards: [firstCard, firstDraw],
      bet: activeHand.bet,
      splitAces: isAceSplit,
      status: 'active',
      result: null,
      payout: 0,
    }

    const secondHand: BlackjackHand = {
      cards: [secondCard, secondDraw],
      bet: activeHand.bet,
      splitAces: isAceSplit,
      status: 'pending',
      result: null,
      payout: 0,
    }

    hands.splice(0, hands.length, firstHand, secondHand)

    if (isAceSplit) {
      // Aをスプリットした場合は各1枚で終了
      firstHand.status = 'stood'
      secondHand.status = 'stood'
      activeHandIndex = -1

    } else {
      // 最初の手札が21なら自動的に終了
      if (blackjackScore(firstHand.cards) === 21) {
        firstHand.status = 'stood'
        activeHandIndex = activateNextBlackjackHand(
          hands,
          0
        )
      } else {
        activeHandIndex = 0
      }
    }

  } else {

    // =====================================
    // HIT / STAND / DOUBLE
    // =====================================

    // スプリットしたAには追加カードを引けない
    if (activeHand.splitAces) {
      return json({
        error: 'スプリットしたAには追加でカードを引けません',
      }, 400)
    }

    // DOUBLEは各手札の最初の2枚だけ
    if (
      action === 'double' &&
      activeHand.cards.length !== 2
    ) {
      return json({
        error: 'DOUBLEは手札の最初の2枚のときだけ使用できます',
      }, 400)
    }

    if (action === 'stand') {
      activeHand.status = 'stood'

    } else if (action === 'hit' || action === 'double') {

      if (deck.length < 1) {
        return json({
          error: 'カードが不足しています',
        }, 500)
      }

      if (action === 'double') {
        additionalBet = activeHand.bet
        additionalBetReason = 'double'

        activeHand.bet += additionalBet
      }

      const nextCard = drawBlackjackCard(deck)

      if (!nextCard) {
        return json({
          error: 'カードが不足しています',
        }, 500)
      }

      activeHand.cards.push(nextCard)

      const score = blackjackScore(activeHand.cards)

      if (score > 21) {
        activeHand.status = 'bust'
        activeHand.result = 'player_bust'
        activeHand.payout = 0

      } else if (
        action === 'double' ||
        score === 21
      ) {
        activeHand.status = 'stood'
      }

    }

    // 手札が終了したら次の手札に移る
    if (activeHand.status !== 'active') {
      activeHandIndex = activateNextBlackjackHand(
        hands,
        activeHandIndex
      )
    }
  }

  // =====================================
  // 全手札の状態を確認
  // =====================================

  const allHandsFinished = hands.every(
    hand =>
      hand.status === 'stood' ||
      hand.status === 'bust'
  )

  let newStatus: 'active' | 'settled' =
    allHandsFinished ? 'settled' : 'active'

  let result: string | null = null
  let payout = 0

  if (allHandsFinished) {

    // バーストしていない手札があればディーラーがプレイ
    if (hands.some(hand => hand.status !== 'bust')) {
      playDealer(dealerCards, deck)
    }

    // 手札ごとに個別精算
    for (const hand of hands) {

      if (hand.status === 'bust') {
        hand.result = 'player_bust'
        hand.payout = 0
        continue
      }

      const round = resolveBlackjack(
        hand.cards,
        dealerCards,
        hand.bet
      )

      hand.result = round.result
      hand.payout = round.payout

      payout += round.payout
    }

    result = hands.length > 1
      ? 'split_complete'
      : hands[0].result ?? 'player_win'

    activeHandIndex = -1
  }

  // 各手札のベット合計
  const newBet = hands.reduce(
    (total, hand) => total + hand.bet,
    0
  )

  const visibleIndex = activeHandIndex >= 0
    ? activeHandIndex
    : 0

  const visibleHand = hands[visibleIndex]

  // =====================================
  // DB側で更新・CHIP精算を一括処理
  // =====================================

  const { data, error } = await auth.admin.rpc(
    'casino_blackjack_advance_v2',
    {
      p_game_id: game.id,
      p_user_id: auth.user.id,
      p_expected_version: game.version,

      p_player_cards: visibleHand.cards,
      p_dealer_cards: dealerCards,
      p_remaining_deck: deck,

      p_player_hands: hands,
      p_active_hand_index: activeHandIndex,
      p_is_split: hands.length === 2,

      p_new_status: newStatus,
      p_result: result,

      p_additional_bet: additionalBet,
      p_additional_bet_reason: additionalBetReason,
      p_new_bet: newBet,

      p_payout: payout,
    }
  )

  if (error || !data) {
    const message = error?.message ?? ''

    if (message.includes('INSUFFICIENT_CHIPS')) {
      return json({
        error: '追加ベットに必要なチップが不足しています',
      }, 400)
    }

    if (
      message.includes('GAME_VERSION_CONFLICT') ||
      message.includes('GAME_ALREADY_SETTLED')
    ) {
      return json({
        error: 'ゲーム状態が更新されています。再読み込みしてください。',
      }, 409)
    }

    if (
      message.includes('INVALID_BET') ||
      message.includes('BET_LIMIT_EXCEEDED')
    ) {
      return json({
        error: 'ベット金額が不正です',
      }, 400)
    }

    console.error('blackjack action failed:', {
      code: error?.code,
      message,
    })

    return json({
      error: 'ゲーム処理に失敗しました',
    }, 500)
  }

  return json({
    success: true,
    gameId: game.id,
    status: newStatus,
    action,
    result,
    bet: newBet,
    payout,
    balance: data.balance,
    version: data.version,

    playerCards: visibleHand.cards,
    playerScore: blackjackScore(visibleHand.cards),

    playerHands: hands.map(hand => ({
      ...hand,
      score: blackjackScore(hand.cards),
    })),

    activeHandIndex,
    isSplit: hands.length === 2,

    dealerCards: newStatus === 'settled'
      ? dealerCards
      : [dealerCards[0]],

    dealerHoleCardHidden: newStatus === 'active',
  })
}


const SLOT_SYMBOLS = [
  'replay',
  'grape',
  'seven',
  'b',
  'cherry',
  'bell',
  'horse',
] as const

type SlotSymbol = typeof SLOT_SYMBOLS[number]

type SlotWeight = readonly [SlotSymbol, number]

const SLOT_REEL_WEIGHTS: {
  left: readonly SlotWeight[]
  middle: readonly SlotWeight[]
  right: readonly SlotWeight[]
} = {
  left: [
    ['replay', 25],
    ['grape', 25],
    ['seven', 10],
    ['b', 10],
    ['cherry', 10],
    ['bell', 10],
    ['horse', 10],
  ],
  middle: [
    ['replay', 25],
    ['grape', 25],
    ['seven', 5],
    ['b', 5],
    ['cherry', 5],
    ['bell', 20],
    ['horse', 15],
  ],
  right: [
    ['replay', 25],
    ['grape', 25],
    ['seven', 5],
    ['b', 5],
    ['cherry', 10],
    ['bell', 20],
    ['horse', 15],
  ],
}

function weightedSlotPick(
  weights: readonly SlotWeight[],
): SlotSymbol {
  const roll = secureRandomInt(100)
  let cumulative = 0

  for (const [symbol, probability] of weights) {
    cumulative += probability

    if (roll < cumulative) {
      return symbol
    }
  }

  throw new Error('Invalid slot reel probability')
}

function createSlotSymbols(): SlotSymbol[] {
  return [
    weightedSlotPick(SLOT_REEL_WEIGHTS.left),
    weightedSlotPick(SLOT_REEL_WEIGHTS.middle),
    weightedSlotPick(SLOT_REEL_WEIGHTS.right),
  ]
}

// 同じリクエストの再送時には既存の結果を返す
async function findExistingSlot(
  admin: ReturnType<typeof createSupabaseClients>['admin'],
  userId: string,
  requestId: string,
  bet: number
) {
  const { data: existing, error } = await admin
    .from('casino_slot_games')
    .select('*')
    .eq('user_id', userId)
    .eq('request_id', requestId)
    .maybeSingle()

  if (error) {
    throw new Error('SLOT_HISTORY_LOOKUP_FAILED')
  }

  if (!existing) return null

  if (Number(existing.bet) !== bet) {
    throw new Error('IDEMPOTENCY_KEY_REUSED')
  }

  const { data: wallet, error: walletError } = await admin
    .from('casino_wallets')
    .select('balance, slot_free_spins, slot_replay_bet')
    .eq('user_id', userId)
    .single()

  if (walletError || !wallet) {
    throw new Error('WALLET_LOOKUP_FAILED')
  }

  return {
    success: true,
    gameId: existing.id,
    symbols: existing.symbols as SlotSymbol[],
    bet: Number(existing.bet),
    multiplier: Number(existing.multiplier),
    payout: Number(existing.payout),
    netResult: Number(existing.net_result),
    result: existing.result,
    balance: Number(wallet.balance),

    freeSpinUsed: Boolean(existing.is_free_spin),
    freeSpinAwarded: Boolean(existing.free_spin_awarded),
    freeSpinsRemaining: Number(wallet.slot_free_spins ?? 0),
    nextFreeSpinBet:
      wallet.slot_replay_bet == null
        ? null
        : Number(wallet.slot_replay_bet),

    duplicate: true,
  }
}

// スロット抽選API
async function spinSlots(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const body = await readBody(request)

  if (!body) {
    return json({ error: '入力内容が不正です' }, 400)
  }

  const bet = body.bet
  const requestId = body.requestId

  if (
    typeof bet !== 'number' ||
    !Number.isInteger(bet) ||
    bet < 100 ||
    bet > 1000 ||
    bet % 100 !== 0
  ) {
    return json({
      error: 'ベットは100～1000チップ、100チップ単位で指定してください',
    }, 400)
  }

  if (
    typeof requestId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
  ) {
    return json({ error: 'リクエストIDが不正です' }, 400)
  }

  try {
    // 前回成功した同じリクエストなら結果を再利用
    const previous = await findExistingSlot(
      auth.admin,
      auth.user.id,
      requestId,
      bet
    )

    if (previous) {
      return json(previous)
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === 'IDEMPOTENCY_KEY_REUSED'
    ) {
      return json({
        error: 'このリクエストIDは別のベットに使用されています',
      }, 409)
    }

    return json({ error: '履歴を確認できませんでした' }, 500)
  }

  // 抽選は必ずWorker側で実施
  const symbols = createSlotSymbols()

  const { data, error } = await auth.admin.rpc(
    'casino_slots_spin',
    {
      p_user_id: auth.user.id,
      p_request_id: requestId,
      p_bet: bet,
      p_symbols: symbols,
    }
  )

  if (error || !data) {
    const message = error?.message ?? ''

    // 同じリクエストが並行して実行された場合の再確認
    if (message.includes('IDEMPOTENCY_KEY_REUSED')) {
      try {
        const previous = await findExistingSlot(
          auth.admin,
          auth.user.id,
          requestId,
          bet
        )

        if (previous) {
          return json(previous)
        }
      } catch {
        // 下のエラー処理へ
      }
    }

    if (message.includes('INSUFFICIENT_CHIPS')) {
      return json({ error: 'チップが不足しています' }, 400)
    }

    console.error('slot spin failed:', {
      code: error?.code,
      message,
    })

    return json({ error: 'スロットの精算に失敗しました' }, 500)
  }

  return json({
    success: true,
    gameId: data.game_id,
    symbols: data.symbols,
    bet: Number(data.bet),
    multiplier: Number(data.multiplier),
    payout: Number(data.payout),
    netResult: Number(data.net_result),
    result: data.result,
    balance: Number(data.balance),

    // 無料ゲーム情報
    freeSpinUsed: Boolean(data.free_spin_used),
    freeSpinAwarded: Boolean(data.free_spin_awarded),
    freeSpinsRemaining: Number(data.free_spins_remaining ?? 0),
    nextFreeSpinBet:
      data.next_free_spin_bet == null
        ? null
        : Number(data.next_free_spin_bet),

    duplicate: Boolean(data.duplicate),
  })
}


// =====================================
// ポーカー共通エラー処理
// =====================================

function pokerRpcError(message: string) {
  console.error('poker rpc failed:', message)

  if (message.includes('INSUFFICIENT_CHIPS')) {
    return json({ error: '参加チップが不足しています' }, 400)
  }

  if (message.includes('ALREADY_SEATED')) {
    return json({ error: 'すでに別のテーブルに参加しています' }, 409)
  }

  if (message.includes('TABLE_NOT_FOUND')) {
    return json({ error: 'テーブルが見つかりません' }, 404)
  }

  if (message.includes('TABLE_NOT_WAITING')) {
    return json({ error: 'このテーブルは参加受付を終了しています' }, 409)
  }

  if (message.includes('TABLE_FULL')) {
    return json({ error: 'このテーブルは満席です' }, 409)
  }

  if (message.includes('NO_AVAILABLE_SEAT')) {
    return json({ error: '空席がありません' }, 409)
  }

  if (message.includes('GAME_ALREADY_STARTED')) {
    return json({ error: '対戦開始後は退出できません' }, 409)
  }

  if (message.includes('PLAYER_NOT_FOUND')) {
    return json({ error: '参加情報が見つかりません' }, 404)
  }

  if (message.includes('WALLET_NOT_FOUND')) {
    return json({ error: 'チップ口座が見つかりません' }, 404)
  }

  return json({ error: 'ポーカーの処理に失敗しました' }, 500)
}


// =====================================
// ポーカーロビー取得
// =====================================

async function getPokerLobby(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const { data: tables, error: tableError } =
    await auth.admin
      .from('casino_poker_tables')
      .select(`
        id,
        table_name,
        status,
        max_players,
        buy_in,
        small_blind,
        big_blind,
        phase,
        hand_number,
        pot,
        created_at
      `)
      .in('status', ['waiting', 'playing'])
      .order('created_at', { ascending: false })
      .limit(30)

  if (tableError) {
    console.error('poker lobby error:', tableError.message)
    return json({ error: 'ロビーを取得できませんでした' }, 500)
  }

  const tableIds = (tables ?? []).map(table => table.id)

  if (tableIds.length === 0) {
    return json({
      success: true,
      tables: [],
    })
  }

  // 公開してよいプレイヤー情報だけ取得
  const { data: players, error: playerError } =
    await auth.admin
      .from('casino_poker_players')
      .select(`
        table_id,
        user_id,
        seat_no,
        stack,
        status
      `)
      .in('table_id', tableIds)
      .order('seat_no', { ascending: true })

  if (playerError) {
    console.error('poker players error:', playerError.message)
    return json({ error: '参加者情報を取得できませんでした' }, 500)
  }

  const playerList = players ?? []
  const userIds = [...new Set(playerList.map(player => player.user_id))]

  // ユーザー名を取得
  const { data: profiles, error: profileError } =
    await auth.admin
      .from('profiles')
      .select('id, username')
      .in('id', userIds)

  if (profileError) {
    console.error('poker profiles error:', profileError.message)
    return json({ error: 'ユーザー情報を取得できませんでした' }, 500)
  }

  const usernameMap = new Map(
    (profiles ?? []).map(profile => [
      profile.id,
      profile.username,
    ])
  )

  const result = (tables ?? []).map(table => {
    const tablePlayers = playerList.filter(
      player => player.table_id === table.id
    )

    return {
      id: table.id,
      tableName: table.table_name,
      status: table.status,
      phase: table.phase,
      maxPlayers: Number(table.max_players),
      playerCount: tablePlayers.length,
      buyIn: Number(table.buy_in),
      smallBlind: Number(table.small_blind),
      bigBlind: Number(table.big_blind),
      handNumber: Number(table.hand_number),
      pot: Number(table.pot),
      createdAt: table.created_at,

      players: tablePlayers.map(player => ({
        username: usernameMap.get(player.user_id) ?? 'プレイヤー',
        seatNo: Number(player.seat_no),
        stack: Number(player.stack),
        status: player.status,
        isMe: player.user_id === auth.user.id,
      })),
    }
  })

  return json({
    success: true,
    tables: result,
  })
}


// =====================================
// ポーカーテーブル作成
// =====================================

async function createPokerTable(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  // 画面から送られたBUY-INを取得
  const body = await readBody(request)

  // 500・1000・5000 CHIP以外は受け付けない
  const allowedBuyIns = [500, 1000, 5000]

  if (
    !body ||
    typeof body.buyIn !== 'number' ||
    !Number.isSafeInteger(body.buyIn) ||
    !allowedBuyIns.includes(body.buyIn)
  ) {
    return json({
      error: 'BUY-INは500、1000、5000 CHIPから選択してください',
    }, 400)
  }

  const buyIn = body.buyIn

  // SupabaseにBUY-INを渡してテーブル作成
  const { data, error } = await auth.admin.rpc(
    'casino_poker_create_table',
    {
      p_user_id: auth.user.id,
      p_buy_in: buyIn,
    }
  )

  if (error || !data) {
    return pokerRpcError(error?.message ?? 'CREATE_FAILED')
  }

  const result = data as {
    table_id: string
    seat_no: number
    stack: number
    balance: number
    buy_in: number
  }

  return json({
    success: true,
    tableId: result.table_id,
    seatNo: Number(result.seat_no),
    stack: Number(result.stack),
    balance: Number(result.balance),
    buyIn: Number(result.buy_in),
    smallBlind: buyIn / 50,
    bigBlind: buyIn / 25,
  })
}


// =====================================
// ポーカーテーブル参加
// =====================================

async function joinPokerTable(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const body = await readBody(request)

  if (
    !body ||
    typeof body.tableId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.tableId)
  ) {
    return json({ error: 'テーブルIDが不正です' }, 400)
  }

  const { data, error } = await auth.admin.rpc(
    'casino_poker_join_table',
    {
      p_user_id: auth.user.id,
      p_table_id: body.tableId,
    }
  )

  if (error || !data) {
    return pokerRpcError(error?.message ?? 'JOIN_FAILED')
  }

  const result = data as {
    table_id: string
    seat_no: number
    stack: number
    balance: number
    duplicate?: boolean
  }

  return json({
    success: true,
    tableId: result.table_id,
    seatNo: Number(result.seat_no),
    stack: Number(result.stack),
    balance: Number(result.balance),
    duplicate: Boolean(result.duplicate),
  })
}


// =====================================
// ポーカーテーブル退出
// =====================================

async function leavePokerTable(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const body = await readBody(request)

  if (
    !body ||
    typeof body.tableId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.tableId)
  ) {
    return json({ error: 'テーブルIDが不正です' }, 400)
  }

  const { data, error } = await auth.admin.rpc(
    'casino_poker_leave_table',
    {
      p_user_id: auth.user.id,
      p_table_id: body.tableId,
    }
  )

  if (error || !data) {
    return pokerRpcError(error?.message ?? 'LEAVE_FAILED')
  }

  const result = data as {
    refunded: number
    balance: number
    remaining_players: number
  }

  return json({
    success: true,
    refunded: Number(result.refunded),
    balance: Number(result.balance),
    remainingPlayers: Number(result.remaining_players),
  })
}

// =====================================
// ポーカーのカード
// =====================================

const POKER_RANKS = [
  '2', '3', '4', '5', '6', '7',
  '8', '9', 'T', 'J', 'Q', 'K', 'A',
] as const

const POKER_SUITS = [
  'S', 'H', 'D', 'C',
] as const

function createPokerDeck(): string[] {
  const deck: string[] = []

  for (const suit of POKER_SUITS) {
    for (const rank of POKER_RANKS) {
      deck.push(`${rank}${suit}`)
    }
  }

  // Fisher-Yatesシャッフル
  for (let i = deck.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1)

    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }

  return deck
}

// =====================================
// ポーカーゲーム開始
// =====================================

async function startPokerHand(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const body = await readBody(request)

  if (
    !body ||
    typeof body.tableId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.tableId)
  ) {
    return json({ error: 'テーブルIDが不正です' }, 400)
  }

  const tableId = body.tableId

  try {
    // テーブル確認
    const { data: table, error: tableError } =
      await auth.admin
        .from('casino_poker_tables')
        .select('id, status, phase, max_players')
        .eq('id', tableId)
        .maybeSingle()

    if (tableError) {
      throw new Error('TABLE_LOOKUP_FAILED')
    }

    if (!table) {
      return json({ error: 'テーブルが見つかりません' }, 404)
    }

    if (table.status !== 'waiting' || table.phase !== 'waiting') {
      return json({ error: 'このテーブルは開始できません' }, 409)
    }

    // 参加者取得
    const { data: players, error: playersError } =
      await auth.admin
        .from('casino_poker_players')
        .select('user_id, seat_no, stack, status')
        .eq('table_id', tableId)
        .order('seat_no', { ascending: true })

    if (playersError) {
      throw new Error('PLAYER_LOOKUP_FAILED')
    }

    const playerList = players ?? []

    // 2〜6人を確認
    if (playerList.length < 2) {
      return json({
        error: 'ゲーム開始には2人以上必要です',
      }, 400)
    }

    if (
      playerList.length > 6 ||
      playerList.length > Number(table.max_players)
    ) {
      return json({ error: '参加人数が不正です' }, 400)
    }

    // 作成者（座席1）が開始する
    const host = playerList.find(
      player => Number(player.seat_no) === 0
    )

    if (!host || host.user_id !== auth.user.id) {
      return json({
        error: 'テーブル作成者のみゲームを開始できます',
      }, 403)
    }

    if (
      playerList.some(
        player =>
          player.status !== 'waiting' ||
          Number(player.stack) <= 0
      )
    ) {
      return json({
        error: '参加者のチップ状態を確認してください',
      }, 409)
    }

    // 52枚を暗号学的乱数でシャッフル
    const deck = createPokerDeck()

    // 各プレイヤーに2枚ずつ配布
    const deals = playerList.map(player => ({
      user_id: player.user_id,
      hole_cards: [
        deck.pop()!,
        deck.pop()!,
      ],
    }))

    // 2枚ずつ配った残りの山札
    const remainingDeck = deck

    // Supabaseでゲーム開始・ブラインド徴収
    const { data, error } = await auth.admin.rpc(
      'casino_poker_start_hand',
      {
        p_user_id: auth.user.id,
        p_table_id: tableId,
        p_deck: remainingDeck,
        p_deals: deals,
      }
    )

    if (error || !data) {
      const message = error?.message ?? ''

      if (message.includes('NOT_ENOUGH_PLAYERS')) {
        return json({ error: '参加人数が不足しています' }, 400)
      }

      if (
        message.includes('GAME_ALREADY_STARTED')
      ) {
        return json({ error: 'すでにゲームが開始されています' }, 409)
      }

      console.error('poker start failed:', {
        code: error?.code,
        message,
      })

      return json({
        error: 'ゲーム開始に失敗しました',
      }, 500)
    }

    return json({
      success: true,
      tableId,
      handNumber: Number(data.hand_number),
      phase: data.phase,
      dealerSeat: Number(data.dealer_seat),
      smallBlindSeat: Number(data.small_blind_seat),
      bigBlindSeat: Number(data.big_blind_seat),
      turnSeat:
        data.turn_seat == null
          ? null
          : Number(data.turn_seat),
      pot: Number(data.pot),
      currentBet: Number(data.current_bet),
    })

  } catch (error) {
    console.error('poker start error:', error)

    return json({
      error: 'ゲーム開始処理に失敗しました',
    }, 500)
  }
}

// =====================================
// ポーカーの役判定・比較
// =====================================

type PokerShowdownPlayer = {
  user_id: string
  seat_no: number
  stack: number
  hand_contribution: number
  status: string
  hole_cards: string[]
}

type PokerHandValue = {
  category: number
  kickers: number[]
  name: string
  bestFive: string[]
}


function pokerRankValue(card: string): number {
  const index = POKER_RANKS.indexOf(
    card[0] as typeof POKER_RANKS[number]
  )

  if (index < 0 || !POKER_SUITS.includes(
    card[1] as typeof POKER_SUITS[number]
  )) {
    throw new Error('INVALID_POKER_CARD')
  }

  return index + 2
}

// 5枚のカードの役を判定
function evaluatePokerFiveForShowdown(
  cards: string[]
): PokerHandValue {
  if (cards.length !== 5 || new Set(cards).size !== 5) {
    throw new Error('INVALID_POKER_HAND')
  }

  const values = cards
    .map(pokerRankValue)
    .sort((a, b) => b - a)

  const counts = new Map<number, number>()

  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }

  const groups = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || b[0] - a[0]
  )

  const flush = cards.every(
    card => card[1] === cards[0][1]
  )

  const unique = [...new Set(values)]

  let straightHigh = 0

  if (unique.length === 5) {
    if (unique[0] - unique[4] === 4) {
      straightHigh = unique[0]
    } else if (unique.join(',') === '14,5,4,3,2') {
      straightHigh = 5
    }
  }

  // ストレートフラッシュ・ロイヤルフラッシュ
  if (flush && straightHigh > 0) {
    return {
      category: 8,
      kickers: [straightHigh],
      name: straightHigh === 14
        ? 'ロイヤルフラッシュ'
        : 'ストレートフラッシュ',
      bestFive: [...cards],
    }
  }

  // フォーカード
  if (groups[0][1] === 4) {
    return {
      category: 7,
      kickers: [groups[0][0], groups[1][0]],
      name: 'フォーカード',
      bestFive: [...cards],
    }
  }

  // フルハウス
  if (groups[0][1] === 3 && groups[1][1] === 2) {
    return {
      category: 6,
      kickers: [groups[0][0], groups[1][0]],
      name: 'フルハウス',
      bestFive: [...cards],
    }
  }

  // フラッシュ
  if (flush) {
    return {
      category: 5,
      kickers: values,
      name: 'フラッシュ',
      bestFive: [...cards],
    }
  }

  // ストレート
  if (straightHigh > 0) {
    return {
      category: 4,
      kickers: [straightHigh],
      name: 'ストレート',
      bestFive: [...cards],
    }
  }

  // スリーカード
  if (groups[0][1] === 3) {
    return {
      category: 3,
      kickers: [
        groups[0][0],
        ...groups.slice(1).map(group => group[0]).sort(
          (a, b) => b - a
        ),
      ],
      name: 'スリーカード',
      bestFive: [...cards],
    }
  }

  const pairs = groups
    .filter(group => group[1] === 2)
    .map(group => group[0])
    .sort((a, b) => b - a)

  const singles = groups
    .filter(group => group[1] === 1)
    .map(group => group[0])
    .sort((a, b) => b - a)

  // ツーペア
  if (pairs.length === 2) {
    return {
      category: 2,
      kickers: [...pairs, ...singles],
      name: 'ツーペア',
      bestFive: [...cards],
    }
  }

  // ワンペア
  if (pairs.length === 1) {
    return {
      category: 1,
      kickers: [...pairs, ...singles],
      name: 'ワンペア',
      bestFive: [...cards],
    }
  }

  // ハイカード
  return {
    category: 0,
    kickers: values,
    name: 'ハイカード',
    bestFive: [...cards],
  }
}

// 2つの役を比較
// 正の値ならAが強い、負の値ならBが強い、0なら同点
function comparePokerHandValues(
  a: PokerHandValue,
  b: PokerHandValue
): number {
  if (a.category !== b.category) {
    return a.category - b.category
  }

  for (
    let i = 0;
    i < Math.max(a.kickers.length, b.kickers.length);
    i++
  ) {
    const difference =
      (a.kickers[i] ?? 0) - (b.kickers[i] ?? 0)

    if (difference !== 0) return difference
  }

  return 0
}

// 7枚から最強の5枚を選ぶ
function evaluatePokerBestHand(
  holeCards: string[],
  board: string[]
): PokerHandValue {
  const allCards = [...holeCards, ...board]

  if (
    holeCards.length !== 2 ||
    board.length !== 5 ||
    allCards.length !== 7 ||
    new Set(allCards).size !== 7
  ) {
    throw new Error('INVALID_SHOWDOWN_CARDS')
  }

  let best: PokerHandValue | null = null

  function search(
    start: number,
    selected: string[]
  ) {
    if (selected.length === 5) {
      const evaluated =
        evaluatePokerFiveForShowdown(selected)

      if (
        best === null ||
        comparePokerHandValues(evaluated, best) > 0
      ) {
        best = evaluated
      }

      return
    }

    for (
      let i = start;
      i <= allCards.length - (5 - selected.length);
      i++
    ) {
      selected.push(allCards[i])
      search(i + 1, selected)
      selected.pop()
    }
  }

  search(0, [])

  if (!best) {
    throw new Error('HAND_EVALUATION_FAILED')
  }

  return best
}


// =====================================
// メインポット・サイドポット計算
// =====================================

function buildPokerSettlement(
  table: {
    hand_number: number
    pot: number
    community_cards: string[]
    dealer_seat: number | null
    max_players: number
  },
  players: PokerShowdownPlayer[],
  usernameMap: Map<string, string>
) {
  const totalPot = Number(table.pot)

  const contributionTotal = players.reduce(
    (sum, player) =>
      sum + Number(player.hand_contribution),
    0
  )

  if (contributionTotal !== totalPot) {
    throw new Error('POT_AMOUNT_MISMATCH')
  }

  const livePlayers = players.filter(
    player => player.status !== 'folded'
  )

  if (livePlayers.length === 0) {
    throw new Error('NO_WINNER')
  }

  const awards = new Map<string, number>(
    players.map(player => [player.user_id, 0])
  )

  const sidePots: Array<{
    name: string
    amount: number
    winners: string[]
  }> = []

  const evaluations = new Map<string, PokerHandValue>()

  // 最後の1人だけが残った場合
  if (livePlayers.length === 1) {
    awards.set(livePlayers[0].user_id, totalPot)

    sidePots.push({
      name: 'メインポット',
      amount: totalPot,
      winners: [
        usernameMap.get(livePlayers[0].user_id) ?? 'プレイヤー',
      ],
    })
  } else {
    const board = table.community_cards

    if (!Array.isArray(board) || board.length !== 5) {
      throw new Error('INCOMPLETE_SHOWDOWN_BOARD')
    }

    // 生存プレイヤーの役を評価
    for (const player of livePlayers) {
      evaluations.set(
        player.user_id,
        evaluatePokerBestHand(
          player.hole_cards,
          board
        )
      )
    }

    // チップ投入額の境界を作る
    const levels = [
      ...new Set(
        players
          .map(player => Number(player.hand_contribution))
          .filter(amount => amount > 0)
      ),
    ].sort((a, b) => a - b)

    let previousLevel = 0

    for (const level of levels) {
      const contributors = players.filter(
        player =>
          Number(player.hand_contribution) >= level
      )

      const layerAmount =
        (level - previousLevel) * contributors.length

      previousLevel = level

      if (layerAmount <= 0) continue

      let eligible = contributors.filter(
        player => player.status !== 'folded'
      )

      // 上位の投入者が全員フォールドした場合、
      // 生存プレイヤー間でその層の勝者を判定
      if (eligible.length === 0) {
        eligible = livePlayers
      }

      let best: PokerHandValue | null = null

      for (const player of eligible) {
        const value = evaluations.get(player.user_id)

        if (!value) {
          throw new Error('HAND_EVALUATION_FAILED')
        }

        if (
          best === null ||
          comparePokerHandValues(value, best) > 0
        ) {
          best = value
        }
      }

      if (!best) {
        throw new Error('NO_WINNER')
      }

      const winners = eligible.filter(player => {
        const value = evaluations.get(player.user_id)
        return value !== undefined &&
          comparePokerHandValues(value, best!) === 0
      })

      // 同点者をディーラーの左隣から順に並べる
      const dealerSeat = Number(table.dealer_seat ?? -1)
      const seatCount = Number(table.max_players)

      winners.sort((a, b) => {
        const distanceA = dealerSeat < 0
          ? Number(a.seat_no)
          : (
              Number(a.seat_no) - dealerSeat + seatCount
            ) % seatCount || seatCount

        const distanceB = dealerSeat < 0
          ? Number(b.seat_no)
          : (
              Number(b.seat_no) - dealerSeat + seatCount
            ) % seatCount || seatCount

        return distanceA - distanceB
      })

      const share = Math.floor(
        layerAmount / winners.length
      )

      const remainder = layerAmount % winners.length

      winners.forEach((winner, index) => {
        awards.set(
          winner.user_id,
          (awards.get(winner.user_id) ?? 0) +
            share +
            (index < remainder ? 1 : 0)
        )
      })

      sidePots.push({
        name: sidePots.length === 0
          ? 'メインポット'
          : `サイドポット${sidePots.length}`,
        amount: layerAmount,
        winners: winners.map(
          player =>
            usernameMap.get(player.user_id) ?? 'プレイヤー'
        ),
      })
    }
  }

  // 払い戻し合計を検証
  const paidTotal = [...awards.values()].reduce(
    (sum, amount) => sum + amount,
    0
  )

  if (paidTotal !== totalPot) {
    throw new Error('PAYOUT_AMOUNT_MISMATCH')
  }

  const winnerDetails = players
    .filter(player => (awards.get(player.user_id) ?? 0) > 0)
    .map(player => {
      const hand = evaluations.get(player.user_id)

      return {
        userId: player.user_id,
        username:
          usernameMap.get(player.user_id) ?? 'プレイヤー',
        role: hand?.name ?? '全員フォールド',
        bestFive: hand?.bestFive ?? [],
        payout: awards.get(player.user_id) ?? 0,
      }
    })

  const lastResult = {
    handNumber: Number(table.hand_number),
    pot: totalPot,
    board: table.community_cards,
    winners: winnerDetails,
    sidePots,
  }

  // DB関数には全プレイヤーの配当を渡す
  const awardPayload = players.map(player => ({
    user_id: player.user_id,
    amount: awards.get(player.user_id) ?? 0,
  }))

  return {
    awards: awardPayload,
    lastResult,
  }
}

// =====================================
// ポーカー対戦情報取得
// =====================================

// =====================================
// ポーカー対戦情報取得・自動精算
// =====================================

async function getPokerTable(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const url = new URL(request.url)
  const tableId = url.searchParams.get('tableId')

  if (
    !tableId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tableId)
  ) {
    return json({ error: 'テーブルIDが不正です' }, 400)
  }

  try {
    // テーブル取得
    const { data: initialTable, error: tableError } =
      await auth.admin
        .from('casino_poker_tables')
        .select(`
          id,
          table_name,
          status,
          phase,
          max_players,
          buy_in,
          small_blind,
          big_blind,
          hand_number,
          dealer_seat,
          small_blind_seat,
          big_blind_seat,
          turn_seat,
          pot,
          current_bet,
          min_raise,
          community_cards,
          version,
          last_result
        `)
        .eq('id', tableId)
        .maybeSingle()

    if (tableError) {
      console.error('poker table lookup failed:', tableError.message)
      return json({ error: 'テーブル取得に失敗しました' }, 500)
    }

    if (!initialTable) {
      return json({ error: 'テーブルが見つかりません' }, 404)
    }

    let currentTable = initialTable

    // プレイヤー情報取得
    const loadPlayers = async () => {
      return await auth.admin
        .from('casino_poker_players')
        .select(`
          user_id,
          seat_no,
          stack,
          street_bet,
          hand_contribution,
          status,
          has_acted,
          hole_cards
        `)
        .eq('table_id', tableId)
        .order('seat_no', { ascending: true })
    }

    const initialPlayers = await loadPlayers()

    if (initialPlayers.error || !initialPlayers.data) {
      return json({ error: '参加者取得に失敗しました' }, 500)
    }

    let currentPlayers = initialPlayers.data

    // テーブル参加者本人か確認
    if (!currentPlayers.some(
      player => player.user_id === auth.user.id
    )) {
      return json({
        error: 'このテーブルの参加者ではありません',
      }, 403)
    }

    // ユーザー名取得
    const loadProfiles = async (userIds: string[]) => {
      return await auth.admin
        .from('profiles')
        .select('id, username')
        .in('id', userIds)
    }

    let profilesResult = await loadProfiles(
      currentPlayers.map(player => player.user_id)
    )

    if (profilesResult.error) {
      return json({ error: 'ユーザー情報を取得できませんでした' }, 500)
    }

    let usernameMap = new Map(
      (profilesResult.data ?? []).map(profile => [
        profile.id,
        profile.username,
      ])
    )

    // =====================================
    // Showdownならサーバー側で自動精算
    // =====================================

    if (
      currentTable.status === 'playing' &&
      currentTable.phase === 'showdown'
    ) {
      const settlement = buildPokerSettlement(
        {
          hand_number: Number(currentTable.hand_number),
          pot: Number(currentTable.pot),
          community_cards:
            currentTable.community_cards as string[],
          dealer_seat: currentTable.dealer_seat,
          max_players: Number(currentTable.max_players),
        },
        currentPlayers as PokerShowdownPlayer[],
        usernameMap
      )

      const { error: settleError } =
        await auth.admin.rpc(
          'casino_poker_settle_hand',
          {
            p_user_id: auth.user.id,
            p_table_id: tableId,
            p_expected_version: Number(currentTable.version),
            p_awards: settlement.awards,
            p_last_result: settlement.lastResult,
          }
        )

      // 複数ユーザーの同時取得で、別のリクエストが
      // 先に精算した場合は最新状態を再取得する
      if (
        settleError &&
        !settleError.message.includes('STALE_STATE')
      ) {
        console.error('poker settlement failed:', {
          code: settleError.code,
          message: settleError.message,
        })

        return json({
          error: 'ポーカーの勝敗精算に失敗しました',
        }, 500)
      }

      // 精算後のテーブル情報を再取得
      const refreshedTable =
        await auth.admin
          .from('casino_poker_tables')
          .select(`
            id,
            table_name,
            status,
            phase,
            max_players,
            buy_in,
            small_blind,
            big_blind,
            hand_number,
            dealer_seat,
            small_blind_seat,
            big_blind_seat,
            turn_seat,
            pot,
            current_bet,
            min_raise,
            community_cards,
            version,
            last_result
          `)
          .eq('id', tableId)
          .single()

      if (refreshedTable.error || !refreshedTable.data) {
        return json({ error: '精算結果を取得できませんでした' }, 500)
      }

      currentTable = refreshedTable.data

      const refreshedPlayers = await loadPlayers()

      if (refreshedPlayers.error || !refreshedPlayers.data) {
        return json({ error: '参加者情報を更新できませんでした' }, 500)
      }

      currentPlayers = refreshedPlayers.data

      profilesResult = await loadProfiles(
        currentPlayers.map(player => player.user_id)
      )

      if (profilesResult.error) {
        return json({ error: 'ユーザー情報を取得できませんでした' }, 500)
      }

      usernameMap = new Map(
        (profilesResult.data ?? []).map(profile => [
          profile.id,
          profile.username,
        ])
      )
    }

    // 精算後も参加者本人か再確認
    const myPlayer = currentPlayers.find(
      player => player.user_id === auth.user.id
    )

    if (!myPlayer) {
      return json({
        error: '参加者情報が見つかりません',
      }, 403)
    }

    // 自分の手札だけ返す
    // 精算後はhole_cardsが空になる
    const myHoleCards = (
      myPlayer.hole_cards ?? []
    ) as string[]

    return json({
      success: true,

      table: {
        id: currentTable.id,
        tableName: currentTable.table_name,
        status: currentTable.status,
        phase: currentTable.phase,
        maxPlayers: Number(currentTable.max_players),
        buyIn: Number(currentTable.buy_in),
        smallBlind: Number(currentTable.small_blind),
        bigBlind: Number(currentTable.big_blind),
        handNumber: Number(currentTable.hand_number),
        dealerSeat: currentTable.dealer_seat,
        smallBlindSeat: currentTable.small_blind_seat,
        bigBlindSeat: currentTable.big_blind_seat,
        turnSeat: currentTable.turn_seat,
        pot: Number(currentTable.pot),
        currentBet: Number(currentTable.current_bet),
        minRaise: Number(currentTable.min_raise),
        communityCards:
          (currentTable.community_cards ?? []) as string[],
        version: Number(currentTable.version),
        lastResult: currentTable.last_result ?? null,
      },

      myHoleCards,

      // 相手のhole_cardsは絶対に返さない
      players: currentPlayers.map(player => ({
        username:
          usernameMap.get(player.user_id) ?? 'プレイヤー',
        seatNo: Number(player.seat_no),
        stack: Number(player.stack),
        streetBet: Number(player.street_bet),
        handContribution: Number(player.hand_contribution),
        status: player.status,
        hasActed: player.has_acted,
        isMe: player.user_id === auth.user.id,
      })),
    })

  } catch (error) {
    console.error('getPokerTable failed:', error)

    return json({
      error: error instanceof Error
        ? error.message === 'POT_AMOUNT_MISMATCH'
          ? 'ポットと参加者の投入額が一致しません'
          : '対戦情報の取得・精算に失敗しました'
        : '対戦情報の取得に失敗しました',
    }, 500)
  }
}

// =====================================
// ポーカーのアクション処理
// =====================================

async function actPoker(
  request: Request,
  env: Env
) {
  const auth = await authenticateBlackjackRequest(request, env)

  if (!auth) {
    return json({ error: 'ログインが必要です' }, 401)
  }

  const body = await readBody(request)

  if (!body) {
    return json({ error: '入力内容が不正です' }, 400)
  }

  const tableId = body.tableId
  const action = body.action
  const amount = body.amount ?? 0
  const expectedVersion = body.expectedVersion

  // テーブルID確認
  if (
    typeof tableId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tableId)
  ) {
    return json({ error: 'テーブルIDが不正です' }, 400)
  }

  // アクション確認
  const allowedActions = [
    'fold',
    'check',
    'call',
    'bet',
    'raise',
    'all_in',
  ]

  if (
    typeof action !== 'string' ||
    !allowedActions.includes(action)
  ) {
    return json({ error: 'アクションが不正です' }, 400)
  }

  // 金額確認
  if (
    typeof amount !== 'number' ||
    !Number.isSafeInteger(amount) ||
    amount < 0
  ) {
    return json({ error: 'ベット金額が不正です' }, 400)
  }

  if (
    (action === 'bet' || action === 'raise') &&
    amount <= 0
  ) {
    return json({ error: 'ベット金額を指定してください' }, 400)
  }

  // ゲーム状態のバージョン確認
  if (
    typeof expectedVersion !== 'number' ||
    !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 0
  ) {
    return json({ error: 'ゲーム情報が不正です' }, 400)
  }

  try {
    const { data, error } = await auth.admin.rpc(
      'casino_poker_act',
      {
        p_user_id: auth.user.id,
        p_table_id: tableId,
        p_action: action,
        p_amount: amount,
        p_expected_version: expectedVersion,
      }
    )

    if (error || !data) {
      const message = error?.message ?? ''

      const errorMap: Record<string, string> = {
        TABLE_NOT_FOUND: 'テーブルが見つかりません',
        GAME_NOT_ACTIVE: 'ゲームは進行していません',
        STALE_STATE: 'ゲーム情報が更新されています。画面を更新してください',
        PLAYER_NOT_FOUND: 'プレイヤー情報が見つかりません',
        PLAYER_NOT_ACTIVE: '現在この操作はできません',
        NOT_YOUR_TURN: 'あなたのターンではありません',
        CANNOT_CHECK: 'チェックできません。コールまたはフォールドしてください',
        NOTHING_TO_CALL: 'コールする必要はありません',
        BET_NOT_ALLOWED: '現在ベットできません',
        RAISE_NOT_ALLOWED: '現在レイズできません',
        RAISE_NOT_REOPENED: '現在レイズはできません',
        BET_TOO_SMALL: '最低ベット額に達していません',
        RAISE_TOO_SMALL: '最低レイズ額に達していません',
        INVALID_BET_AMOUNT: 'ベット金額が不正です',
        INVALID_ACTION: 'アクションが不正です',
        INVALID_INPUT: '入力内容が不正です',
        INVALID_GAME_PHASE: 'ゲーム進行状態が不正です',
      }

      const matchedError = Object.entries(errorMap).find(
        ([key]) => message.includes(key)
      )

      if (matchedError) {
        const status = [
          'STALE_STATE',
          'NOT_YOUR_TURN',
          'GAME_NOT_ACTIVE',
        ].some(key => message.includes(key)) ? 409 : 400

        return json({
          error: matchedError[1],
        }, status)
      }

      console.error('poker action failed:', {
        code: error?.code,
        message,
      })

      return json({
        error: 'アクション処理に失敗しました',
      }, 500)
    }

    return json({
      success: true,
      action: data.action,
      amount: Number(data.amount),
      phase: data.phase,
      pot: Number(data.pot),
      currentBet: Number(data.current_bet),
      minRaise: Number(data.min_raise),
      turnSeat:
        data.turn_seat == null
          ? null
          : Number(data.turn_seat),
      communityCards: data.community_cards,
      version: Number(data.version),
    })

  } catch (error) {
    console.error('poker action error:', error)

    return json({
      error: 'アクション処理に失敗しました',
    }, 500)
  }
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url)

    try {
      if (
        request.method === 'GET' &&
        url.pathname === '/api/health'
      ) {
        return json({
          success: true,
          message: 'Cloudflare Worker is running',
        })
      }

      if (
        request.method === 'GET' &&
        url.pathname === '/api/casino/wallet'
      ) {
        return await getCasinoWallet(request, env)
      }

      if (
        request.method === 'GET' &&
        url.pathname === '/api/casino/blackjack/current'
      ) {
        return await getCurrentBlackjack(request, env)
      }

      // ブラックジャック開始
      if (
        request.method === 'POST' &&
        url.pathname === '/api/casino/blackjack/start'
      ) {
        return await startBlackjack(request, env)
      }

      // ブラックジャック操作
      if (
        request.method === 'POST' &&
        url.pathname === '/api/casino/blackjack/action'
      ) {
        return await blackjackAction(request, env)
      }

      // スロット抽選
      if (
        request.method === 'POST' &&
        url.pathname === '/api/casino/slots/spin'
      ) {
        return await spinSlots(request, env)
      }


      if (
        request.method === 'GET' &&
        url.pathname === '/api/casino/poker/lobby'
      ) {
        return await getPokerLobby(request, env)
      }

      if (
        request.method === 'POST' &&
        url.pathname === '/api/user/register'
      ) {
        return await registerUser(request, env)
      }

      if (
        request.method === 'POST' &&
        url.pathname === '/api/user/login'
      ) {
        return await loginUser(request, env)
      }

      if (
        request.method === 'POST' &&
        url.pathname === '/api/admin/register'
      ) {
        return await registerAdmin(request, env)
      }

      if (
        request.method === 'POST' &&
        url.pathname === '/api/admin/login'
      ) {
        return await loginAdmin(request, env)
      }

      // =====================================
      // 管理者API
      // =====================================

      // 一般ユーザー一覧
      if (
        request.method === 'GET' &&
        url.pathname === '/api/admin/users'
      ) {
        return await getAdminUsers(request, env)
      }

      // CHIP配布
      if (
        request.method === 'POST' &&
        url.pathname === '/api/admin/chips/grant'
      ) {
        return await adminGrantChips(request, env)
      }

      // 一般ユーザー登録解除
      if (
        request.method === 'POST' &&
        url.pathname === '/api/admin/users/delete'
      ) {
        return await adminDeleteUser(request, env)
      }

      // CHIP配布履歴
      if (
        request.method === 'GET' &&
        url.pathname === '/api/admin/chips/history'
      ) {
        return await getAdminChipHistory(request, env)
      }

      // ポーカーロビー
      if (
        request.method === 'GET' &&
        url.pathname === '/api/casino/poker/lobby'
      ) {
        return await getPokerLobby(request, env)
      }

      // テーブル作成
      if (
        request.method === 'POST' &&
        url.pathname === '/api/casino/poker/create'
      ) {
        return await createPokerTable(request, env)
      }

      // テーブル参加
      if (
        request.method === 'POST' &&
        url.pathname === '/api/casino/poker/join'
      ) {
        return await joinPokerTable(request, env)
      }

      // テーブル退出
      if (
        request.method === 'POST' &&
        url.pathname === '/api/casino/poker/leave'
      ) {
        return await leavePokerTable(request, env)
      }

      // ポーカーゲーム開始
      if (
        request.method === 'POST' &&
        url.pathname === '/api/casino/poker/start'
      ) {
        return await startPokerHand(request, env)
      }

      // ポーカー対戦情報
      if (
        request.method === 'GET' &&
        url.pathname === '/api/casino/poker/table'
      ) {
        return await getPokerTable(request, env)
      }

      // ポーカーアクション
      if (
        request.method === 'POST' &&
        url.pathname === '/api/casino/poker/action'
      ) {
        return await actPoker(request, env)
      }

      if (url.pathname.startsWith('/api/')) {
        return json({ error: 'Not found' }, 404)
      }



      return new Response('Not Found', { status: 404 })
    } catch (error) {
      console.error('API ERROR:', {
        path: url.pathname,
        name: error instanceof Error
          ? error.name
          : 'UnknownError',
        message: error instanceof Error
          ? error.message
          : String(error),
        stack: error instanceof Error
          ? error.stack
          : undefined,
      })

      return json({
        error: 'サーバー内部でエラーが発生しました',
      }, 500)
    }
  },

  // =====================================
  // 土日 CHIP 自動配布
  // =====================================
  async scheduled(
    controller: ScheduledController,
    env: Env,
    _ctx: ExecutionContext
  ) {
    const { admin } = createSupabaseClients(env)

    const scheduledAt = new Date(
      controller.scheduledTime
    ).toISOString()

    console.log('Weekend CHIP distribution started:', {
      cron: controller.cron,
      scheduledAt,
    })

    const { data, error } = await admin.rpc(
      'casino_weekend_distribute_chips',
      {
        p_scheduled_at: scheduledAt,
      }
    )

    if (error) {
      console.error('Weekend CHIP distribution failed:', {
        code: error.code,
        message: error.message,
      })

      throw new Error('WEEKEND_CHIP_DISTRIBUTION_FAILED')
    }

    console.log('Weekend CHIP distribution completed:', data)
  },
} satisfies ExportedHandler<Env>
