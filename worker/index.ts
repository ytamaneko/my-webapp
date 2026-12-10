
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
  if (!body) return json({ error: '入力内容が不正です' }, 400)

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
    return json({ error: 'ユーザー情報を確認できませんでした' }, 500)
  }

  if (existing) {
    return json({ error: 'このユーザー名は使用されています' }, 409)
  }

  // 推測できない内部メールアドレスを生成
  const authEmail =
    `user-${crypto.randomUUID()}@users.example.com`

  // Supabase Authユーザー作成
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
    return json({ error: 'ユーザーを登録できませんでした' }, 400)
  }

  // profilesテーブルに登録
  const { error: profileError } = await admin
    .from('profiles')
    .insert({
      id: created.user.id,
      username,
      auth_email: authEmail,
    })

  // profilesへの登録に失敗した場合はAuthユーザーを取り消す
  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id)

    if (profileError.code === '23505') {
      return json({ error: 'このユーザー名は使用されています' }, 409)
    }

    return json({ error: 'プロフィールを登録できませんでした' }, 500)
  }

  return json({
    success: true,
    message: '登録しました。ユーザー名とパスワードでログインしてください。',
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
    return json({ error: 'ユーザー名またはパスワードが違います' }, 401)
  }

  return json({
    success: true,
    session: data.session,
    user: {
      id: profile.id,
      username,
      role: 'user',
    },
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

    return json({ error: 'ゲーム情報を取得できませんでした' }, 500)
  }

  if (!game) {
    return json({
      success: true,
      current: null,
    })
  }

  const playerCards = game.player_cards as BlackjackCard[]
  const dealerCards = game.dealer_cards as BlackjackCard[]

  return json({
    success: true,
    current: {
      gameId: game.id,
      bet: Number(game.bet),
      status: 'active',
      result: null,
      payout: 0,
      playerCards,
      playerScore: blackjackScore(playerCards),
      dealerCards: [dealerCards[0]],
      dealerHoleCardHidden: true,
    },
  })
}

// ゲーム開始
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

  const { data, error } = await auth.admin.rpc(
    'casino_blackjack_start',
    {
      p_user_id: auth.user.id,
      p_bet: bet,
      p_player_cards: playerCards,
      p_dealer_cards: dealerCards,
      p_remaining_deck: deck,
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

    return json({ error: 'ゲームを開始できませんでした' }, 500)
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
    dealerCards: status === 'settled'
      ? dealerCards
      : [dealerCards[0]],
    dealerHoleCardHidden: status === 'active',
  })
}

// HIT・STAND・DOUBLE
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
    !['hit', 'stand', 'double'].includes(String(body.action))
  ) {
    return json({ error: '操作内容が不正です' }, 400)
  }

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

    return json({ error: 'ゲーム情報を取得できませんでした' }, 500)
  }

  if (!game) {
    return json({ error: 'ゲームが見つかりません' }, 404)
  }

  if (game.status !== 'active') {
    return json({ error: 'このゲームは終了しています' }, 409)
  }

  const playerCards = [
    ...(game.player_cards as BlackjackCard[]),
  ]

  const dealerCards = [
    ...(game.dealer_cards as BlackjackCard[]),
  ]

  const deck = [
    ...(game.remaining_deck as BlackjackCard[]),
  ]

  const action = String(body.action)

  let newStatus: 'active' | 'settled' = 'active'
  let result: string | null = null
  let payout = 0
  let additionalBet = 0

  if (action === 'double') {
    if (game.version !== 1 || playerCards.length !== 2) {
      return json({
        error: 'DOUBLEは最初の2枚のときだけ使用できます',
      }, 400)
    }

    additionalBet = Number(game.bet)
  }

  // HITまたはDOUBLEで1枚引く
  if (action === 'hit' || action === 'double') {
    const nextCard = deck.pop()

    if (!nextCard) {
      return json({ error: 'カードが不足しています' }, 500)
    }

    playerCards.push(nextCard)
  }

  const playerScore = blackjackScore(playerCards)

  // バースト
  if (playerScore > 21) {
    newStatus = 'settled'
    result = 'player_bust'
    payout = 0
  } else if (action === 'stand' || action === 'double' || playerScore === 21) {
    // ディーラーのプレイ
    playDealer(dealerCards, deck)

    const newBet = Number(game.bet) + additionalBet

    const round = resolveBlackjack(
      playerCards,
      dealerCards,
      newBet
    )

    newStatus = 'settled'
    result = round.result
    payout = round.payout
  }

  // DB側でゲーム更新・残高精算を一括処理
  const { data, error } = await auth.admin.rpc(
    'casino_blackjack_advance',
    {
      p_game_id: game.id,
      p_user_id: auth.user.id,
      p_expected_version: game.version,
      p_player_cards: playerCards,
      p_dealer_cards: dealerCards,
      p_remaining_deck: deck,
      p_new_status: newStatus,
      p_result: result,
      p_additional_bet: additionalBet,
      p_payout: payout,
    }
  )

  if (error || !data) {
    const message = error?.message ?? ''

    if (message.includes('INSUFFICIENT_CHIPS')) {
      return json({ error: 'チップが不足しています' }, 400)
    }

    if (
      message.includes('GAME_VERSION_CONFLICT') ||
      message.includes('GAME_ALREADY_SETTLED')
    ) {
      return json({
        error: 'ゲーム状態が更新されています。再読み込みしてください。',
      }, 409)
    }

    console.error('blackjack action failed:', {
      code: error?.code,
      message,
    })

    return json({ error: 'ゲーム処理に失敗しました' }, 500)
  }

  return json({
    success: true,
    gameId: game.id,
    status: newStatus,
    action,
    result,
    bet: Number(game.bet) + additionalBet,
    payout,
    balance: data.balance,
    version: data.version,
    playerCards,
    playerScore,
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

      if (request.method !== 'POST') {
        if (url.pathname.startsWith('/api/')) {
          return json({ error: 'Method not allowed' }, 405)
        }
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
} satisfies ExportedHandler<Env>
