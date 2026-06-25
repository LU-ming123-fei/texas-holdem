/**
 * 德州扑克游戏核心逻辑
 * 管理房间、牌局状态、下注轮次、底池计算
 */

const {
  HAND_RANK, HAND_NAMES, createDeck, shuffleDeck,
  rankToString, suitToSymbol, cardToString,
  evaluateBestHand, compareHands
} = require('./hand-evaluator');

// 游戏阶段
const PHASE = {
  WAITING: 'waiting',
  PREFLOP: 'preflop',
  FLOP: 'flop',
  TURN: 'turn',
  RIVER: 'river',
  SHOWDOWN: 'showdown'
};

// 默认筹码设置
const DEFAULT_CHIPS = 1000;
const SMALL_BLIND = 10;
const BIG_BLIND = 20;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 9;

class Player {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.chips = DEFAULT_CHIPS;
    this.holeCards = [];
    this.currentBet = 0;      // 本轮已下注额
    this.totalBet = 0;        // 本局总下注额
    this.isFolded = false;
    this.isAllIn = false;
    this.isSittingOut = false;
    this.seatIndex = -1;
  }

  resetForHand() {
    this.holeCards = [];
    this.currentBet = 0;
    this.totalBet = 0;
    this.isFolded = false;
    this.isAllIn = false;
  }

  addChips(amount) {
    this.chips += amount;
  }

  deductChips(amount) {
    const actual = Math.min(amount, this.chips);
    this.chips -= actual;
    this.currentBet += actual;
    this.totalBet += actual;
    if (this.chips === 0 && amount > 0) {
      this.isAllIn = true;
    }
    return actual;
  }

  refillIfEmpty() {
    if (this.chips <= 0) {
      this.chips = DEFAULT_CHIPS;
      return true;
    }
    return false;
  }

  toJSON(skipCards = false) {
    const data = {
      id: this.id,
      name: this.name,
      chips: this.chips,
      currentBet: this.currentBet,
      totalBet: this.totalBet,
      isFolded: this.isFolded,
      isAllIn: this.isAllIn,
      seatIndex: this.seatIndex
    };
    if (!skipCards) {
      data.holeCards = this.holeCards;
    }
    return data;
  }
}

class GameRoom {
  constructor(code) {
    this.code = code;
    this.players = [];          // Player[]
    this.deck = [];
    this.communityCards = [];
    this.pot = 0;
    this.sidePots = [];         // [{ amount, eligibleIds }]
    this.phase = PHASE.WAITING;
    this.dealerIndex = -1;
    this.currentPlayerIndex = -1;
    this.lastRaiseIndex = -1;
    this.currentBet = 0;        // 当前轮最高下注额
    this.minRaise = BIG_BLIND;
    this.handCount = 0;
    this.hostId = null;
    this.actionHistory = [];
    // 追踪每轮谁已经行动过
    this.seatsActedThisRound = new Set(); // seat indices who have acted this round
  }

  addPlayer(id, name) {
    if (this.players.length >= MAX_PLAYERS) return null;
    if (this.players.find(p => p.id === id)) return null;

    const player = new Player(id, name);
    // 找空座位
    const takenSeats = this.players.map(p => p.seatIndex).sort((a, b) => a - b);
    let seat = 0;
    while (takenSeats.includes(seat)) seat++;
    player.seatIndex = seat;
    this.players.push(player);

    if (!this.hostId) this.hostId = id;
    return player;
  }

  removePlayer(id) {
    const idx = this.players.findIndex(p => p.id === id);
    if (idx === -1) return null;
    const player = this.players[idx];
    this.players.splice(idx, 1);
    if (this.hostId === id && this.players.length > 0) {
      this.hostId = this.players[0].id;
    }
    return player;
  }

  getPlayer(id) {
    return this.players.find(p => p.id === id);
  }

  getActivePlayers() {
    return this.players.filter(p => !p.isFolded && !p.isSittingOut);
  }

  canStart() {
    const active = this.players.filter(p => !p.isSittingOut);
    return active.length >= MIN_PLAYERS && this.phase === PHASE.WAITING;
  }

  /**
   * 开始新一局
   */
  startHand() {
    if (!this.canStart()) return false;

    // 重置所有玩家
    for (const p of this.players) {
      p.resetForHand();
      p.refillIfEmpty(); // 欢乐豆自动补充
    }

    this.deck = shuffleDeck(createDeck());
    this.communityCards = [];
    this.pot = 0;
    this.sidePots = [];
    this.actionHistory = [];
    this.handCount++;
    this.phase = PHASE.PREFLOP;

    // 确定庄家位置
    const activePlayers = this.players.filter(p => !p.isSittingOut);
    if (this.dealerIndex === -1) {
      // 开局随机选庄家
      const randomIdx = Math.floor(Math.random() * activePlayers.length);
      this.dealerIndex = activePlayers[randomIdx].seatIndex;
    } else {
      // 顺时针移动到下一个未坐出的玩家
      const sorted = [...this.players].filter(p => !p.isSittingOut)
        .sort((a, b) => a.seatIndex - b.seatIndex);
      const currentDealer = this.players.find(p => p.seatIndex === this.dealerIndex);
      let idx = sorted.findIndex(p => p.id === currentDealer?.id);
      idx = (idx + 1) % sorted.length;
      this.dealerIndex = sorted[idx].seatIndex;
    }

    // 发底牌：每人2张
    for (const p of this.players) {
      if (!p.isSittingOut) {
        p.holeCards = [this.deck.pop(), this.deck.pop()];
      }
    }

    // 安排盲注
    this.postBlinds();

    // 设置当前玩家（大盲下家）
    this.advanceToNextActive();

    return true;
  }

  /**
   * 安排小盲和大盲
   */
  postBlinds() {
    const active = this.players.filter(p => !p.isSittingOut)
      .sort((a, b) => a.seatIndex - b.seatIndex);
    const dealerSeat = this.dealerIndex;
    const dealerIdx = active.findIndex(p => p.seatIndex === dealerSeat);

    // 小盲 = 庄家顺时针下一个
    const sbIdx = (dealerIdx + 1) % active.length;
    const sbPlayer = active[sbIdx];
    const sbAmount = sbPlayer.deductChips(SMALL_BLIND);
    this.pot += sbAmount;

    // 大盲 = 小盲顺时针下一个
    const bbIdx = (dealerIdx + 2) % active.length;
    const bbPlayer = active[bbIdx];
    const bbAmount = bbPlayer.deductChips(BIG_BLIND);
    this.pot += bbAmount;

    this.currentBet = BIG_BLIND;
    this.minRaise = BIG_BLIND;
    this.lastRaiseIndex = bbPlayer.seatIndex;

    this.actionHistory.push({
      type: 'blind',
      sb: { player: sbPlayer.id, amount: sbAmount },
      bb: { player: bbPlayer.id, amount: bbAmount }
    });
  }

  /**
   * 获取下一个未行动的活跃玩家
   */
  getNextActivePlayer(fromSeat) {
    const active = this.players.filter(p => !p.isSittingOut && !p.isFolded && !p.isAllIn)
      .sort((a, b) => a.seatIndex - b.seatIndex);
    if (active.length <= 1) return null;

    const fromIdx = active.findIndex(p => p.seatIndex === fromSeat);
    const nextIdx = (fromIdx + 1) % active.length;
    return active[nextIdx];
  }

  advanceToNextActive() {
    const active = this.players.filter(p => !p.isSittingOut && !p.isFolded && !p.isAllIn);
    if (active.length <= 1) {
      this.currentPlayerIndex = -1;
      return;
    }

    // 如果是第一轮（翻牌前），从大盲下家开始
    if (this.phase === PHASE.PREFLOP && this.currentPlayerIndex === -1) {
      const sorted = active.sort((a, b) => a.seatIndex - b.seatIndex);
      const dealerSeat = this.dealerIndex;
      const dealerIdx = sorted.findIndex(p => p.seatIndex === dealerSeat);
      // 大盲位置 = dealer + 2
      const startIdx = (dealerIdx + 3) % sorted.length;
      this.currentPlayerIndex = sorted[startIdx].seatIndex;
      return;
    }

    // 一般情况：从当前玩家顺时针到下一个未行动的
    if (this.currentPlayerIndex !== -1) {
      const next = this.getNextActivePlayer(this.currentPlayerIndex);
      if (next) {
        this.currentPlayerIndex = next.seatIndex;
      } else {
        this.currentPlayerIndex = -1;
      }
    } else {
      // 新的一轮，从庄家顺时针第一个未行动的
      const sorted = active.sort((a, b) => a.seatIndex - b.seatIndex);
      const dealerIdx = sorted.findIndex(p => p.seatIndex === this.dealerIndex);
      const firstIdx = (dealerIdx + 1) % sorted.length;
      this.currentPlayerIndex = sorted[firstIdx].seatIndex;
    }
  }

  /**
   * 处理玩家行动
   */
  handleAction(playerId, action, amount) {
    const player = this.getPlayer(playerId);
    if (!player || player.seatIndex !== this.currentPlayerIndex) {
      return { success: false, error: '不是你的回合' };
    }
    if (player.isFolded || player.isAllIn) {
      return { success: false, error: '你已经行动过了' };
    }

    let result = { success: true, action };

    switch (action) {
      case 'fold':
        player.isFolded = true;
        result.details = `${player.name} 弃牌`;
        break;

      case 'check':
        if (player.currentBet < this.currentBet) {
          return { success: false, error: '不能过牌，必须跟注或加注' };
        }
        result.details = `${player.name} 过牌`;
        break;

      case 'call':
        const callAmount = Math.min(this.currentBet - player.currentBet, player.chips);
        const called = player.deductChips(callAmount);
        this.pot += called;
        result.details = `${player.name} 跟注 ${called}`;
        result.amount = called;
        break;

      case 'raise':
        const minRaiseTotal = this.currentBet + this.minRaise;
        if (amount < minRaiseTotal && amount < player.chips + player.currentBet) {
          return { success: false, error: `加注至少需要 ${minRaiseTotal} 筹码` };
        }
        const raiseAmount = Math.min(amount - player.currentBet, player.chips);
        const raised = player.deductChips(raiseAmount);
        this.pot += raised;
        this.currentBet = player.currentBet;
        this.lastRaiseIndex = player.seatIndex;
        // 更新最低加注额 = 本次加注额
        this.minRaise = raised;
        result.details = `${player.name} 加注到 ${this.currentBet}`;
        result.amount = raised;
        // 有人加注，重置行动记录，所有人都需要重新行动
        this.seatsActedThisRound.clear();
        break;

      case 'all_in':
        const allInAmount = player.chips;
        const allInned = player.deductChips(allInAmount);
        this.pot += allInned;
        if (player.currentBet > this.currentBet) {
          this.currentBet = player.currentBet;
          this.lastRaiseIndex = player.seatIndex;
          this.seatsActedThisRound.clear();
        }
        result.details = `${player.name} ALL-IN ${allInned}`;
        result.amount = allInned;
        break;

      default:
        return { success: false, error: '未知行动' };
    }

    // 记录该玩家本轮已行动
    this.seatsActedThisRound.add(player.seatIndex);

    this.actionHistory.push({ action, player: playerId, amount, phase: this.phase });

    return result;
  }

  /**
   * 获取按座位号排序的活跃玩家列表
   */
  getActiveInOrder() {
    return this.players
      .filter(p => !p.isSittingOut && !p.isFolded)
      .sort((a, b) => a.seatIndex - b.seatIndex);
  }

  /**
   * 获取下一个应该行动的玩家
   */
  getNextActivePlayer(fromSeat) {
    const active = this.players.filter(p => !p.isSittingOut && !p.isFolded && !p.isAllIn)
      .sort((a, b) => a.seatIndex - b.seatIndex);
    if (active.length <= 1) return null;

    const fromIdx = active.findIndex(p => p.seatIndex === fromSeat);
    const nextIdx = (fromIdx + 1) % active.length;
    return active[nextIdx];
  }

  advanceToNextActive() {
    const active = this.players.filter(p => !p.isSittingOut && !p.isFolded && !p.isAllIn);
    if (active.length <= 1) {
      this.currentPlayerIndex = -1;
      return;
    }

    // 如果是第一轮（翻牌前），确定第一个行动玩家
    if (this.phase === PHASE.PREFLOP && this.seatsActedThisRound.size === 0) {
      const sorted = active.sort((a, b) => a.seatIndex - b.seatIndex);
      const dealerSeat = this.dealerIndex;
      const dealerIdx = sorted.findIndex(p => p.seatIndex === dealerSeat);
      if (sorted.length === 2) {
        // 两人局：庄家/小盲先行动（翻牌前）
        // 庄家 = 小盲 (dealer+1 % 2)
        this.currentPlayerIndex = sorted[(dealerIdx + 1) % 2].seatIndex;
      } else {
        // 多人局：大盲的下家先行动（dealer + 3）
        this.currentPlayerIndex = sorted[(dealerIdx + 3) % sorted.length].seatIndex;
      }
      return;
    }

    // 正常情况：从当前玩家顺时针到下一个
    if (this.currentPlayerIndex !== -1) {
      const next = this.getNextActivePlayer(this.currentPlayerIndex);
      if (next) {
        this.currentPlayerIndex = next.seatIndex;
      } else {
        this.currentPlayerIndex = -1;
      }
    } else {
      // 新的一轮，从庄家顺时针第一个
      const sorted = active.sort((a, b) => a.seatIndex - b.seatIndex);
      const dealerIdx = sorted.findIndex(p => p.seatIndex === this.dealerIndex);
      const firstIdx = (dealerIdx + 1) % sorted.length;
      this.currentPlayerIndex = sorted[firstIdx].seatIndex;
    }
  }

  /**
   * 检查下注轮是否结束
   */
  isBettingRoundComplete() {
    const active = this.players.filter(p => !p.isSittingOut && !p.isFolded);
    const nonAllIn = active.filter(p => !p.isAllIn);

    // 只剩一人或无人需要行动
    if (active.length <= 1) return true;
    if (nonAllIn.length <= 1) return true;

    // 检查所有人的下注是否相等
    const allBetsMatch = active.every(p => p.isAllIn || p.currentBet === this.currentBet);
    if (!allBetsMatch) return false;

    // 获取所有尚未全下的玩家座位
    const nonAllInSeats = new Set(nonAllIn.map(p => p.seatIndex));

    // 检查是否所有人都已经行动过一轮
    // 即：seatsActedThisRound 包含所有 nonAllIn 玩家
    for (const seat of nonAllInSeats) {
      if (!this.seatsActedThisRound.has(seat)) {
        return false; // 还有人没行动
      }
    }

    // 检查是否回到了加注者的座位（需要再次行动）
    // 预翻牌特殊规则：大盲若无人加注，大盲有权行动（check或raise）
    if (this.phase === PHASE.PREFLOP && this.currentBet === BIG_BLIND) {
      // 如果大盲已经行动过了，则结束
      if (this.seatsActedThisRound.has(this.lastRaiseIndex)) {
        return true;
      }
      // 如果当前轮到的是大盲，则大盲还没行动，不结束
      return this.currentPlayerIndex !== this.lastRaiseIndex;
    }

    // 正常情况：如果所有人都已行动且下注相等，并回到加注者，结束
    if (this.currentPlayerIndex === this.lastRaiseIndex) {
      return true;
    }

    // 如果当前玩家已经行动过（即转了一圈回来了），结束
    if (this.seatsActedThisRound.has(this.currentPlayerIndex)) {
      return true;
    }

    return false;
  }

  /**
   * 进入下一阶段
   */
  advancePhase() {
    // 检查是否只剩一人未弃牌
    const active = this.players.filter(p => !p.isSittingOut && !p.isFolded);
    if (active.length === 1) {
      // 直接结束，该玩家获胜
      return this.endHand(active[0]);
    }

    // 重置当前轮下注
    for (const p of this.players) {
      p.currentBet = 0;
    }
    this.currentBet = 0;
    this.minRaise = BIG_BLIND;
    this.seatsActedThisRound = new Set();
    this.currentPlayerIndex = -1;

    switch (this.phase) {
      case PHASE.PREFLOP:
        this.phase = PHASE.FLOP;
        this.communityCards.push(this.deck.pop(), this.deck.pop(), this.deck.pop());
        break;
      case PHASE.FLOP:
        this.phase = PHASE.TURN;
        this.communityCards.push(this.deck.pop());
        break;
      case PHASE.TURN:
        this.phase = PHASE.RIVER;
        this.communityCards.push(this.deck.pop());
        break;
      case PHASE.RIVER:
        this.phase = PHASE.SHOWDOWN;
        return this.doShowdown();
    }

    // 推进到第一个行动玩家
    this.advanceToNextActive();

    // 如果所有玩家都是all-in，自动发牌并摊牌
    const allInOrFolded = this.players.filter(
      p => !p.isSittingOut && !p.isFolded
    ).every(p => p.isAllIn);
    if (allInOrFolded) {
      // 自动发完所有公共牌
      while (this.phase !== PHASE.SHOWDOWN) {
        switch (this.phase) {
          case PHASE.FLOP:
            this.communityCards.push(this.deck.pop(), this.deck.pop(), this.deck.pop());
            break;
          case PHASE.TURN:
            this.communityCards.push(this.deck.pop());
            break;
          case PHASE.RIVER:
            this.communityCards.push(this.deck.pop());
            break;
        }
        if (this.phase === PHASE.RIVER) {
          this.phase = PHASE.SHOWDOWN;
          break;
        }
        this.phase = this.phase === PHASE.FLOP ? PHASE.TURN :
                    this.phase === PHASE.TURN ? PHASE.RIVER : PHASE.SHOWDOWN;
      }
      return this.doShowdown();
    }

    return { type: 'phase_change', phase: this.phase, communityCards: [...this.communityCards] };
  }

  /**
   * 摊牌
   */
  doShowdown() {
    const active = this.players.filter(p => !p.isSittingOut && !p.isFolded);

    if (active.length === 1) {
      return this.endHand(active[0]);
    }

    // 计算 side pots
    const potResults = this.calculatePots(active);

    return {
      type: 'showdown',
      phase: PHASE.SHOWDOWN,
      communityCards: [...this.communityCards],
      pots: potResults
    };
  }

  /**
   * 计算底池分配（含 side pot）
   */
  calculatePots(activePlayers) {
    // 收集所有参与者的总下注
    const allParticipants = this.players.filter(p => !p.isSittingOut && !p.isFolded);

    // 按照总下注排序（从小到大）
    const sorted = [...allParticipants].sort((a, b) => a.totalBet - b.totalBet);
    const results = [];

    let processedChips = 0;

    for (let i = 0; i < sorted.length; i++) {
      const currentPlayer = sorted[i];
      if (currentPlayer.totalBet <= processedChips) continue;

      const level = currentPlayer.totalBet - processedChips;
      // 所有 totalBet >= currentPlayer.totalBet 的人参与这个 pot
      const eligible = allParticipants.filter(p => p.totalBet >= currentPlayer.totalBet);

      if (eligible.length === 0) continue;

      const potAmount = level * eligible.length;

      // 在这组人里比牌
      let winner = eligible[0];
      let bestHand = evaluateBestHand(winner.holeCards, this.communityCards);

      for (let j = 1; j < eligible.length; j++) {
        const hand = evaluateBestHand(eligible[j].holeCards, this.communityCards);
        if (hand && bestHand && compareHands(hand, bestHand) > 0) {
          winner = eligible[j];
          bestHand = hand;
        } else if (hand && bestHand && compareHands(hand, bestHand) === 0) {
          // 平局 - 暂不处理，用附加信息
        }
      }

      // 处理平局
      const winners = [winner];
      for (let j = 0; j < eligible.length; j++) {
        if (eligible[j].id !== winner.id) {
          const hand = evaluateBestHand(eligible[j].holeCards, this.communityCards);
          if (hand && bestHand && compareHands(hand, bestHand) === 0) {
            winners.push(eligible[j]);
          }
        }
      }

      const eachShare = Math.floor(potAmount / winners.length);
      const remainder = potAmount - eachShare * winners.length;

      results.push({
        amount: potAmount,
        winners: winners.map(w => ({
          id: w.id,
          name: w.name,
          hand: bestHand,
          handName: bestHand ? HAND_NAMES[bestHand.rank] : '未知',
          cards: [...w.holeCards],
          winAmount: eachShare + (winners.indexOf(w) === 0 ? remainder : 0)
        })),
        isSidePot: i > 0
      });

      processedChips = currentPlayer.totalBet;
    }

    return results;
  }

  /**
   * 结束牌局，分配底池
   */
  endHand(winner) {
    const result = {
      type: 'hand_end',
      winner: {
        id: winner.id,
        name: winner.name,
        hand: null,
        handName: '个人获胜（其他人均弃牌）',
        cards: [...winner.holeCards],
        winAmount: this.pot
      },
      pot: this.pot,
      communityCards: [...this.communityCards]
    };

    winner.addChips(this.pot);

    // 显示所有未弃牌玩家的手牌
    result.showCards = this.players
      .filter(p => !p.isSittingOut && !p.isFolded && p.id !== winner.id)
      .map(p => ({
        id: p.id,
        name: p.name,
        cards: [...p.holeCards]
      }));

    return result;
  }

  /**
   * 获取当前玩家的可用行动
   */
  getAvailableActions(playerId) {
    const player = this.getPlayer(playerId);
    if (!player || player.isFolded || player.isAllIn) return [];

    const actions = [];
    const needsToCall = this.currentBet - player.currentBet;

    // 检查
    if (needsToCall === 0) {
      actions.push('check');
    }

    // 跟注
    if (needsToCall > 0 && player.chips > 0) {
      actions.push('call');
    }

    // 加注
    const minRaiseTotal = this.currentBet + this.minRaise;
    if (player.chips + player.currentBet >= minRaiseTotal) {
      actions.push('raise');
    }

    // 全下
    actions.push('all_in');

    // 弃牌
    actions.push('fold');

    return actions;
  }

  /**
   * 获取下一个行动玩家
   */
  getCurrentPlayer() {
    if (this.currentPlayerIndex === -1) return null;
    return this.players.find(p => p.seatIndex === this.currentPlayerIndex);
  }

  /**
   * 获取游戏状态（发送给客户端）
   */
  getState(forPlayerId = null, skipCards = true) {
    const state = {
      code: this.code,
      phase: this.phase,
      pot: this.pot,
      communityCards: [...this.communityCards],
      currentBet: this.currentBet,
      minRaise: this.minRaise,
      dealerIndex: this.dealerIndex,
      currentPlayerIndex: this.currentPlayerIndex,
      handCount: this.handCount,
      players: this.players.map(p => {
        const playerData = {
          id: p.id,
          name: p.name,
          chips: p.chips,
          currentBet: p.currentBet,
          totalBet: p.totalBet,
          isFolded: p.isFolded,
          isAllIn: p.isAllIn,
          seatIndex: p.seatIndex
        };
        // 给自己看底牌
        if (forPlayerId && p.id === forPlayerId) {
          playerData.holeCards = p.holeCards;
        }
        return playerData;
      }),
      lastAction: this.actionHistory.length > 0
        ? this.actionHistory[this.actionHistory.length - 1]
        : null
    };

    // 如果当前玩家是自己的话，告诉可用行动
    if (forPlayerId) {
      const currentPlayer = this.getCurrentPlayer();
      if (currentPlayer && currentPlayer.id === forPlayerId) {
        state.availableActions = this.getAvailableActions(forPlayerId);
        state.raiseMin = this.currentBet + this.minRaise;
        state.raiseMax = currentPlayer.chips + currentPlayer.currentBet;
      }
    }

    return state;
  }

  /**
   * 转为 JSON（不含敏感信息）
   */
  toJSON() {
    return this.getState(null, true);
  }
}

module.exports = {
  PHASE,
  Player,
  GameRoom,
  DEFAULT_CHIPS,
  SMALL_BLIND,
  BIG_BLIND,
  MIN_PLAYERS,
  MAX_PLAYERS
};
