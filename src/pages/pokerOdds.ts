export type PokerOddsResult = {
  currentRole: string
  maxRole: string
  maxRoleProbability: number
  maxRoleHits: number
  bestUpgradeRole: string | null
  bestUpgradeProbability: number
  flushDraw: {
    suit: string
    probability: number
  } | null
  exact: boolean
  sampleCount: number
}

const RANKS = '23456789TJQKA'
const SUITS = ['S', 'H', 'D', 'C']

const ROLE_NAMES = [
  'ハイカード',
  'ワンペア',
  'ツーペア',
  'スリーカード',
  'ストレート',
  'フラッシュ',
  'フルハウス',
  'フォーカード',
  'ストレートフラッシュ',
  'ロイヤルフラッシュ',
]

function roleName(rank: number): string {
  return ROLE_NAMES[rank] ?? 'ハイカード'
}

// =====================================
// 5枚のカードの役を判定
// =====================================

function evaluateFive(cards: string[]): number {
  if (cards.length !== 5) return 0

  const values = cards.map(
    card => RANKS.indexOf(card[0]) + 2
  )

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

  const unique = [...new Set(values)].sort(
    (a, b) => b - a
  )

  let straightHigh = 0

  if (unique.length === 5) {
    if (unique[0] - unique[4] === 4) {
      straightHigh = unique[0]
    } else if (
      unique.join(',') === '14,5,4,3,2'
    ) {
      // A-2-3-4-5
      straightHigh = 5
    }
  }

  // ロイヤル / ストレートフラッシュ
  if (flush && straightHigh > 0) {
    return straightHigh === 14 ? 9 : 8
  }

  // フォーカード
  if (groups[0][1] === 4) {
    return 7
  }

  // フルハウス
  if (
    groups[0][1] === 3 &&
    groups[1][1] === 2
  ) {
    return 6
  }

  // フラッシュ
  if (flush) {
    return 5
  }

  // ストレート
  if (straightHigh > 0) {
    return 4
  }

  // スリーカード
  if (groups[0][1] === 3) {
    return 3
  }

  const pairs = groups.filter(
    group => group[1] === 2
  )

  // ツーペア
  if (pairs.length === 2) {
    return 2
  }

  // ワンペア
  if (pairs.length === 1) {
    return 1
  }

  return 0
}

// =====================================
// 5枚未満の現在役
// =====================================

function evaluatePartial(cards: string[]): number {
  const counts = new Map<string, number>()

  for (const card of cards) {
    counts.set(
      card[0],
      (counts.get(card[0]) ?? 0) + 1
    )
  }

  const groups = [...counts.values()].sort(
    (a, b) => b - a
  )

  if (groups[0] >= 4) return 7
  if (groups[0] === 3) return 3

  const pairCount = groups.filter(
    count => count === 2
  ).length

  if (pairCount >= 2) return 2
  if (pairCount === 1) return 1

  return 0
}

// =====================================
// 手札を必ず1枚以上使う最良の役
// =====================================

function bestRole(
  holeCards: string[],
  board: string[]
): number {
  const allCards = [...holeCards, ...board]

  if (allCards.length < 5) {
    return evaluatePartial(allCards)
  }

  let best = 0

  function search(
    start: number,
    selected: string[]
  ) {
    if (selected.length === 5) {

      // 自分の手札を最低1枚使う
      const usesHoleCard = selected.some(
        card => holeCards.includes(card)
      )

      if (!usesHoleCard) return

      const rank = evaluateFive(selected)

      if (rank > best) {
        best = rank
      }

      return
    }

    for (
      let i = start;
      i < allCards.length;
      i++
    ) {
      selected.push(allCards[i])
      search(i + 1, selected)
      selected.pop()
    }
  }

  search(0, [])

  return best
}

// =====================================
// フラッシュ完成判定
// =====================================

function hasHoleCardFlush(
  holeCards: string[],
  board: string[],
  suit: string
): boolean {
  // そのスートの手札を最低1枚持つ必要がある
  if (!holeCards.some(card => card[1] === suit)) {
    return false
  }

  const count = [...holeCards, ...board].filter(
    card => card[1] === suit
  ).length

  return count >= 5
}

// =====================================
// 組み合わせ数
// =====================================

function combinationCount(n: number, k: number): number {
  if (k < 0 || k > n) return 0

  let result = 1

  for (let i = 1; i <= k; i++) {
    result = result * (n - k + i) / i
  }

  return Math.round(result)
}

// =====================================
// 再現可能な乱数
// =====================================

function createRandom(seedText: string) {
  let seed = 2166136261

  for (const char of seedText) {
    seed = Math.imul(
      seed ^ char.charCodeAt(0),
      16777619
    )
  }

  return function random(): number {
    seed += 0x6D2B79F5

    let value = seed

    value = Math.imul(
      value ^ (value >>> 15),
      value | 1
    )

    value ^= value + Math.imul(
      value ^ (value >>> 7),
      value | 61
    )

    return (
      (value ^ (value >>> 14)) >>> 0
    ) / 4294967296
  }
}

// =====================================
// 確率計算本体
// =====================================

export function analyzePokerOdds(
  holeCards: string[],
  board: string[]
): PokerOddsResult {

  const knownCards = [...holeCards, ...board]

  const validCards = knownCards.every(
    card => /^[2-9TJQKA][SHDC]$/.test(card)
  )

  if (
    holeCards.length !== 2 ||
    !validCards ||
    new Set(knownCards).size !== knownCards.length ||
    board.length > 5
  ) {
    throw new Error('ポーカーカード情報が不正です')
  }

  const currentRank = bestRole(
    holeCards,
    board
  )

  const fullDeck = SUITS.flatMap(suit =>
    [...RANKS].map(rank => `${rank}${suit}`)
  )

  const remaining = fullDeck.filter(
    card => !knownCards.includes(card)
  )

  const futureCount = 5 - board.length

  const totalCombinations = combinationCount(
    remaining.length,
    futureCount
  )

  const EXACT_LIMIT = 250000
  const exact = totalCombinations <= EXACT_LIMIT

  const SAMPLE_COUNT = 50000
  const trialCount = exact
    ? totalCombinations
    : SAMPLE_COUNT

  const counts = Array(10).fill(0)

  const flushCounts: Record<string, number> = {
    S: 0,
    H: 0,
    D: 0,
    C: 0,
  }

  function recordRunout(runout: string[]) {
    const finalBoard = [...board, ...runout]

    const finalRank = bestRole(
      holeCards,
      finalBoard
    )

    counts[finalRank]++

    for (const suit of SUITS) {
      if (
        hasHoleCardFlush(
          holeCards,
          finalBoard,
          suit
        )
      ) {
        flushCounts[suit]++
      }
    }
  }

  // ===================================
  // 全組み合わせを正確に調べる
  // ===================================

  if (exact) {

    function enumerate(
      start: number,
      selected: string[]
    ) {
      if (selected.length === futureCount) {
        recordRunout(selected)
        return
      }

      const needed =
        futureCount - selected.length

      for (
        let i = start;
        i <= remaining.length - needed;
        i++
      ) {
        selected.push(remaining[i])
        enumerate(i + 1, selected)
        selected.pop()
      }
    }

    enumerate(0, [])

  } else {

    // =================================
    // 配牌直後などは5万回シミュレーション
    // =================================

    const random = createRandom(
      [...knownCards].sort().join('-')
    )

    for (let trial = 0; trial < trialCount; trial++) {
      const pool = [...remaining]

      // 必要枚数だけ部分シャッフル
      for (let i = 0; i < futureCount; i++) {
        const j =
          i + Math.floor(
            random() * (pool.length - i)
          )

        ;[pool[i], pool[j]] = [pool[j], pool[i]]
      }

      recordRunout(
        pool.slice(0, futureCount)
      )
    }
  }

  // ===================================
  // 理論上の最大役
  // ===================================

  let maxRank = -1

  for (let i = 9; i >= 0; i--) {
    if (counts[i] > 0) {
      maxRank = i
      break
    }
  }

  // 配牌直後はサンプルに出ない最高役も理論上考慮
  if (board.length === 0) {
    const canMakeRoyal = holeCards.some(
      card => 'TJQKA'.includes(card[0])
    )

    maxRank = canMakeRoyal ? 9 : 8
  }

  const maxHits =
    maxRank >= 0 ? counts[maxRank] : 0

  // ===================================
  // 最も起こりやすい上位役
  // ===================================

  let upgradeRank = -1
  let upgradeHits = 0

  for (
    let i = currentRank + 1;
    i <= 9;
    i++
  ) {
    if (counts[i] > upgradeHits) {
      upgradeHits = counts[i]
      upgradeRank = i
    }
  }

  // ===================================
  // 最も完成しやすいフラッシュ
  // ===================================

  let flushSuit: string | null = null
  let flushHits = 0

  for (const suit of SUITS) {
    if (flushCounts[suit] > flushHits) {
      flushHits = flushCounts[suit]
      flushSuit = suit
    }
  }

  return {
    currentRole: roleName(currentRank),

    maxRole: roleName(maxRank),

    maxRoleProbability:
      maxHits / trialCount,

    maxRoleHits: maxHits,

    bestUpgradeRole:
      upgradeRank >= 0
        ? roleName(upgradeRank)
        : null,

    bestUpgradeProbability:
      upgradeHits / trialCount,

    flushDraw:
      flushSuit && flushHits > 0
        ? {
            suit: flushSuit,
            probability: flushHits / trialCount,
          }
        : null,

    exact,
    sampleCount: trialCount,
  }
}