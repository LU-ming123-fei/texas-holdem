/**
 * 德州扑克手牌评估器
 * 从7张牌（2底牌+5公共牌）中选出最优5张组合，评估牌型并比较大小
 */

const RANK_ORDER = {
  2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8,
  9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14
};

const HAND_RANK = {
  HIGH_CARD: 0,
  ONE_PAIR: 1,
  TWO_PAIR: 2,
  THREE_OF_A_KIND: 3,
  STRAIGHT: 4,
  FLUSH: 5,
  FULL_HOUSE: 6,
  FOUR_OF_A_KIND: 7,
  STRAIGHT_FLUSH: 8,
  ROYAL_FLUSH: 9
};

const HAND_NAMES = {
  0: '高牌',
  1: '一对',
  2: '两对',
  3: '三条',
  4: '顺子',
  5: '同花',
  6: '葫芦',
  7: '四条',
  8: '同花顺',
  9: '皇家同花顺'
};

function createDeck() {
  const suits = ['h', 'd', 'c', 's'];
  const ranks = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  const deck = [];
  for (const suit of suits) {
    for (const rank of ranks) {
      deck.push({ suit, rank });
    }
  }
  return deck;
}

function shuffleDeck(deck) {
  const d = [...deck];
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

function rankToString(rank) {
  const map = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  return map[rank] || String(rank);
}

function suitToSymbol(suit) {
  const map = { h: '♥', d: '♦', c: '♣', s: '♠' };
  return map[suit] || suit;
}

function cardToString(card) {
  return rankToString(card.rank) + suitToSymbol(card.suit);
}

/**
 * 从5张牌中评估牌型
 * 返回值: { rank: HAND_RANK, score: number[], name: string }
 * score 用于比较同牌型，从大到小排列关键牌值
 */
function evaluateFiveCards(cards) {
  if (cards.length !== 5) throw new Error('需要恰好5张牌');

  const ranks = cards.map(c => c.rank).sort((a, b) => b - a);
  const suits = cards.map(c => c.suit);

  const isFlush = suits.every(s => s === suits[0]);

  // 检查顺子
  let isStraight = false;
  let straightHigh = ranks[0];

  // 常规顺子
  if (ranks[0] - ranks[4] === 4 && new Set(ranks).size === 5) {
    isStraight = true;
  }
  // 特殊: A-2-3-4-5 (轮盘顺)
  if (ranks[0] === 14 && ranks[1] === 5 && ranks[2] === 4 && ranks[3] === 3 && ranks[4] === 2) {
    isStraight = true;
    straightHigh = 5; // 轮盘顺以5为高牌
  }

  // 统计牌值出现次数
  const rankCounts = {};
  for (const r of ranks) {
    rankCounts[r] = (rankCounts[r] || 0) + 1;
  }
  const counts = Object.entries(rankCounts).map(([r, c]) => ({ rank: parseInt(r), count: c }));
  counts.sort((a, b) => b.count - a.count || b.rank - a.rank);

  const countVals = counts.map(c => c.count);

  // 判断牌型
  if (isFlush && isStraight) {
    if (straightHigh === 14) {
      return { rank: HAND_RANK.ROYAL_FLUSH, score: [14], name: '皇家同花顺' };
    }
    return { rank: HAND_RANK.STRAIGHT_FLUSH, score: [straightHigh], name: '同花顺' };
  }

  if (countVals[0] === 4) {
    const fourRank = counts[0].rank;
    const kicker = counts[1].rank;
    return { rank: HAND_RANK.FOUR_OF_A_KIND, score: [fourRank, kicker], name: '四条' };
  }

  if (countVals[0] === 3 && countVals[1] === 2) {
    return { rank: HAND_RANK.FULL_HOUSE, score: [counts[0].rank, counts[1].rank], name: '葫芦' };
  }

  if (isFlush) {
    return { rank: HAND_RANK.FLUSH, score: ranks, name: '同花' };
  }

  if (isStraight) {
    return { rank: HAND_RANK.STRAIGHT, score: [straightHigh], name: '顺子' };
  }

  if (countVals[0] === 3) {
    const threeRank = counts[0].rank;
    const kickers = counts.slice(1).map(c => c.rank).sort((a, b) => b - a);
    return { rank: HAND_RANK.THREE_OF_A_KIND, score: [threeRank, ...kickers], name: '三条' };
  }

  if (countVals[0] === 2 && countVals[1] === 2) {
    const pairs = counts.filter(c => c.count === 2).map(c => c.rank).sort((a, b) => b - a);
    const kicker = counts.find(c => c.count === 1).rank;
    return { rank: HAND_RANK.TWO_PAIR, score: [...pairs, kicker], name: '两对' };
  }

  if (countVals[0] === 2) {
    const pairRank = counts[0].rank;
    const kickers = counts.slice(1).map(c => c.rank).sort((a, b) => b - a);
    return { rank: HAND_RANK.ONE_PAIR, score: [pairRank, ...kickers], name: '一对' };
  }

  return { rank: HAND_RANK.HIGH_CARD, score: ranks, name: '高牌' };
}

/**
 * 从7张牌中选出最优5张组合，返回最佳评估结果
 */
function evaluateBestHand(holeCards, communityCards) {
  const allCards = [...holeCards, ...communityCards];
  if (allCards.length < 5) {
    // 如果不够5张（翻牌前/中），只基于已有牌评估
    if (allCards.length <= 2) {
      return null;
    }
    // 不够5张时选最多牌的组合
    return evaluateFiveCards(allCards.slice(0, 5));
  }

  const n = allCards.length;
  let best = null;

  // 生成所有C(n,5)组合
  function combinations(arr, k) {
    const result = [];
    function helper(start, chosen) {
      if (chosen.length === k) {
        result.push([...chosen]);
        return;
      }
      for (let i = start; i < arr.length; i++) {
        chosen.push(arr[i]);
        helper(i + 1, chosen);
        chosen.pop();
      }
    }
    helper(0, []);
    return result;
  }

  const combos = combinations(allCards, 5);
  for (const combo of combos) {
    const result = evaluateFiveCards(combo);
    if (!best || compareHands(result, best) > 0) {
      best = result;
    }
  }

  return best;
}

/**
 * 比较两手牌
 * 返回值: 正数=hand1赢, 负数=hand2赢, 0=平局
 */
function compareHands(hand1, hand2) {
  if (hand1.rank !== hand2.rank) {
    return hand1.rank - hand2.rank;
  }
  for (let i = 0; i < Math.min(hand1.score.length, hand2.score.length); i++) {
    if (hand1.score[i] !== hand2.score[i]) {
      return hand1.score[i] - hand2.score[i];
    }
  }
  return 0;
}

/**
 * 比较两个玩家的手牌（使用holeCards + communityCards）
 */
function comparePlayers(player1Cards, player2Cards, communityCards) {
  const h1 = evaluateBestHand(player1Cards, communityCards);
  const h2 = evaluateBestHand(player2Cards, communityCards);
  if (!h1 && !h2) return 0;
  if (!h1) return -1;
  if (!h2) return 1;
  return compareHands(h1, h2);
}

module.exports = {
  HAND_RANK,
  HAND_NAMES,
  createDeck,
  shuffleDeck,
  rankToString,
  suitToSymbol,
  cardToString,
  evaluateFiveCards,
  evaluateBestHand,
  compareHands,
  comparePlayers
};
