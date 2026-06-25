/**
 * 德州扑克客户端
 * 管理 WebSocket 通信、UI 渲染、用户交互
 */

// ============== 状态管理 ==============
const state = {
  ws: null,
  playerId: null,
  playerName: '',
  roomCode: '',
  isHost: false,
  gameState: null,
  myCards: [],
  isMyTurn: false,
  raiseSliderVisible: false,
  phaseOrder: ['waiting', 'preflop', 'flop', 'turn', 'river', 'showdown'],
  phaseNames: {
    waiting: '等待开始',
    preflop: '翻牌前',
    flop: '翻牌',
    turn: '转牌',
    river: '河牌',
    showdown: '摊牌'
  },
  seatPositions: [
    'seat-pos-0', 'seat-pos-1', 'seat-pos-2', 'seat-pos-3',
    'seat-pos-4', 'seat-pos-5', 'seat-pos-6', 'seat-pos-7'
  ],
  seatColors: [
    '#e74c3c', '#3498db', '#2ecc71', '#f39c12',
    '#9b59b6', '#1abc9c', '#e67e22', '#34495e'
  ]
};

// ============== DOM 引用 ==============
const dom = {
  // 大厅
  lobbyScreen: () => document.getElementById('lobby-screen'),
  gameScreen: () => document.getElementById('game-screen'),
  createName: () => document.getElementById('create-name'),
  joinName: () => document.getElementById('join-name'),
  joinCode: () => document.getElementById('join-code'),
  btnCreate: () => document.getElementById('btn-create'),
  btnJoin: () => document.getElementById('btn-join'),
  lobbyError: () => document.getElementById('lobby-error'),
  tabs: () => document.querySelectorAll('.tab'),

  // 游戏
  roomCodeDisplay: () => document.getElementById('room-code-display'),
  phaseDisplay: () => document.getElementById('phase-display'),
  handCountDisplay: () => document.getElementById('hand-count-display'),
  gameMessage: () => document.getElementById('game-message'),
  playersContainer: () => document.getElementById('players-container'),
  communityCards: () => document.getElementById('community-cards'),
  potDisplay: () => document.getElementById('pot-display'),
  handCards: () => document.getElementById('hand-cards'),
  playerChipsDisplay: () => document.getElementById('player-chips-display'),

  // 操作按钮
  btnFold: () => document.getElementById('btn-fold'),
  btnCheck: () => document.getElementById('btn-check'),
  btnCall: () => document.getElementById('btn-call'),
  btnRaise: () => document.getElementById('btn-raise'),
  btnAllin: () => document.getElementById('btn-allin'),
  raiseControl: () => document.getElementById('raise-control'),
  raiseSlider: () => document.getElementById('raise-slider'),
  raiseAmountDisplay: () => document.getElementById('raise-amount-display'),
  btnConfirmRaise: () => document.getElementById('btn-confirm-raise'),
  btnCancelRaise: () => document.getElementById('btn-cancel-raise'),

  // 弹窗
  resultModal: () => document.getElementById('result-modal'),
  resultTitle: () => document.getElementById('result-title'),
  resultDetails: () => document.getElementById('result-details'),
  resultCards: () => document.getElementById('result-cards'),
  btnNextHand: () => document.getElementById('btn-next-hand'),
  inviteModal: () => document.getElementById('invite-modal'),
  inviteCodeDisplay: () => document.getElementById('invite-code-display'),
  btnCloseInvite: () => document.getElementById('btn-close-invite'),
  btnInvite: () => document.getElementById('btn-invite'),
  btnLeave: () => document.getElementById('btn-leave'),
  btnStartGame: () => document.getElementById('btn-start-game'),

  // 日志
  logEntries: () => document.getElementById('log-entries')
};

// ============== WebSocket ==============
function connect() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host;
  state.ws = new WebSocket(`${protocol}//${host}`);

  state.ws.onopen = () => {
    console.log('WebSocket 已连接');
  };

  state.ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    handleMessage(msg);
  };

  state.ws.onclose = () => {
    console.log('WebSocket 断开');
    showMessage('连接已断开，请刷新页面重连');
  };

  state.ws.onerror = (err) => {
    console.error('WebSocket 错误', err);
  };
}

// ============== 消息处理 ==============
function handleMessage(msg) {
  switch (msg.type) {
    case 'connected':
      console.log('服务器连接成功');
      break;

    case 'room_created':
      state.playerId = msg.playerId;
      state.roomCode = msg.roomCode;
      state.playerName = msg.playerName;
      state.isHost = true;
      state.gameState = msg.gameState;
      showGameScreen();
      updateGameUI();
      break;

    case 'room_joined':
      state.playerId = msg.playerId;
      state.roomCode = msg.roomCode;
      state.playerName = msg.playerName;
      state.gameState = msg.gameState;
      showGameScreen();
      updateGameUI();
      break;

    case 'player_joined':
      if (state.gameState) {
        state.gameState.players = msg.player ? 
          [...state.gameState.players.filter(p => p.id !== msg.player.id), msg.player] :
          state.gameState.players;
      }
      updateGameUI();
      addLog(`${msg.player?.name || '某位玩家'} 加入了房间`);
      break;

    case 'player_left':
      if (state.gameState) {
        state.gameState = msg.gameState || state.gameState;
      }
      updateGameUI();
      addLog(`${msg.playerName || '某位玩家'} 离开了房间`);
      break;

    case 'game_started':
      state.gameState = msg.gameState;
      hideResultModal();
      updateGameUI();
      addLog('游戏开始！');
      break;

    case 'your_cards':
      state.myCards = msg.cards || [];
      if (msg.gameState) {
        state.gameState = msg.gameState;
      }
      updateMyCards();
      updateGameUI();
      break;

    case 'action_result':
      state.gameState = msg.gameState;
      state.isMyTurn = false;
      updateGameUI();
      addLog(msg.details || `${msg.action}`);
      break;

    case 'your_turn':
      state.gameState = msg.gameState;
      state.isMyTurn = true;
      updateGameUI();
      updateActionButtons();
      break;

    case 'phase_change':
      state.gameState = msg.gameState;
      state.isMyTurn = false;
      resetActionButtons();
      updateGameUI();
      if (msg.phase) {
        addLog(`进入 ${state.phaseNames[msg.phase] || msg.phase} 阶段`);
      }
      break;

    case 'showdown':
      state.gameState = msg.gameState;
      updateGameUI();
      if (msg.pots && msg.pots.length > 0) {
        const mainPot = msg.pots[0];
        if (mainPot && mainPot.winners) {
          addLog(`摊牌！${mainPot.winners.map(w => w.name).join(', ')} 以 ${mainPot.winners[0]?.handName || ''} 获胜`);
        }
      }
      break;

    case 'hand_end':
      state.gameState = msg.gameState || state.gameState;
      updateGameUI();

      // 显示结果弹窗
      if (msg.winner) {
        showResultModal(msg);
      } else if (msg.pots) {
        showPotResultModal(msg);
      }

      state.isMyTurn = false;
      resetActionButtons();

      // 显示所有手牌
      if (msg.showCards) {
        for (const sc of msg.showCards) {
          // 已经在结果弹窗中显示
        }
      }
      break;

    case 'error':
      showLobbyError(msg.message);
      break;

    case 'pong':
      break;
  }
}

// ============== UI 更新 ==============

function showGameScreen() {
  dom.lobbyScreen().classList.remove('active');
  dom.gameScreen().classList.add('active');
}

function showMessage(text, duration = 2500) {
  const el = dom.gameMessage();
  el.textContent = text;
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, duration);
}

function showLobbyError(text) {
  const el = dom.lobbyError();
  el.textContent = text;
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 4000);
}

function addLog(text) {
  const el = dom.logEntries();
  const entry = document.createElement('div');
  entry.className = 'log-entry';
  entry.textContent = text;
  el.appendChild(entry);
  el.scrollTop = el.scrollHeight;

  // 限制日志数量
  while (el.children.length > 50) {
    el.removeChild(el.firstChild);
  }
}

function updateGameUI() {
  const gs = state.gameState;
  if (!gs) return;

  dom.roomCodeDisplay().textContent = gs.code || state.roomCode;

  // 阶段显示
  const phaseName = state.phaseNames[gs.phase] || gs.phase;
  dom.phaseDisplay().textContent = phaseName;
  if (gs.handCount) {
    dom.handCountDisplay().textContent = `第 ${gs.handCount} 局`;
  }

  // 底池
  dom.potDisplay().textContent = `底池: ${gs.pot || 0}`;

  // 公共牌
  updateCommunityCards(gs.communityCards);

  // 玩家座位
  updatePlayers(gs.players, gs.currentPlayerIndex, gs.dealerIndex);

  // 自己的筹码
  const me = gs.players?.find(p => p.id === state.playerId);
  if (me) {
    dom.playerChipsDisplay().textContent = `💎 ${me.chips}`;
  }

  // 更新我的底牌区域
  updateMyCards();

  // 显示/隐藏开始按钮（房主+等待中）
  const isHost = state.playerId === state.isHost || gs.players?.find(p => p.id === state.playerId)?.id === state.playerId;
  if (state.isHost && gs.phase === 'waiting') {
    dom.btnStartGame().style.display = 'inline-block';
    dom.btnStartGame().disabled = false;
  } else {
    dom.btnStartGame().style.display = 'none';
  }
}

/**
 * 渲染扑克牌
 */
function createCardElement(card, small = false) {
  const cardDiv = document.createElement('div');
  cardDiv.className = `card${small ? ' card-small' : ''} ${card.suit === 'h' || card.suit === 'd' ? 'red' : 'black'}`;
  cardDiv.innerHTML = `
    <span class="card-rank">${rankToChar(card.rank)}</span>
    <span class="card-suit">${suitToSymbol(card.suit)}</span>
  `;
  return cardDiv;
}

function createCardBack(small = false) {
  const div = document.createElement('div');
  div.className = `card-back${small ? ' card-small' : ''}`;
  return div;
}

function rankToChar(rank) {
  const map = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  return map[rank] || String(rank);
}

function suitToSymbol(suit) {
  const map = { h: '♥', d: '♦', c: '♣', s: '♠' };
  return map[suit] || suit;
}

/**
 * 更新公共牌
 */
function updateCommunityCards(cards) {
  const container = dom.communityCards();
  container.innerHTML = '';

  if (!cards || cards.length === 0) {
    // 显示牌的背面占位
    for (let i = 0; i < 5; i++) {
      container.appendChild(createCardBack());
    }
    return;
  }

  // 显示实际牌 + 剩余背牌
  for (const card of cards) {
    container.appendChild(createCardElement(card, false));
  }

  // 补足未发的牌位
  const remaining = 5 - cards.length;
  for (let i = 0; i < remaining; i++) {
    container.appendChild(createCardBack());
  }
}

/**
 * 更新玩家座位
 */
function updatePlayers(players, currentPlayerIndex, dealerIndex) {
  const container = dom.playersContainer();
  container.innerHTML = '';

  if (!players || players.length === 0) return;

  // 排序玩家（座位号排序）
  const sorted = [...players].sort((a, b) => a.seatIndex - b.seatIndex);

  for (let i = 0; i < sorted.length; i++) {
    const player = sorted[i];
    const seatIdx = player.seatIndex;
    const isMe = player.id === state.playerId;
    const isActive = state.gameState && currentPlayerIndex !== undefined && currentPlayerIndex !== null && player.seatIndex === currentPlayerIndex;
    const isDealer = dealerIndex !== undefined && dealerIndex !== null && player.seatIndex === dealerIndex;
    const isFolded = player.isFolded;

    // 计算座位位置
    const activePlayers = players.filter(p => !p.isSittingOut).sort((a, b) => a.seatIndex - b.seatIndex);
    const posInActive = activePlayers.findIndex(p => p.id === player.id);
    let posClass;

    if (activePlayers.length <= 4) {
      // 少人时调整位置
      const posMap = {
        0: 'seat-pos-0',
        1: 'seat-pos-4',
        2: 'seat-pos-2',
        3: 'seat-pos-6'
      };
      posClass = posMap[posInActive] || `seat-pos-${seatIdx % 8}`;
    } else {
      posClass = state.seatPositions[seatIdx % 8];
    }

    const seat = document.createElement('div');
    seat.className = `player-seat ${posClass}${isActive ? ' active-turn' : ''}${isDealer ? ' dealer' : ''}${isFolded ? ' folded' : ''}`;

    const color = state.seatColors[seatIdx % state.seatColors.length];

    // 是否显示手牌
    let handHtml = '';
    if ((isMe || isFolded) && player.holeCards && player.holeCards.length > 0) {
      let cardsHtml = '';
      for (const card of player.holeCards) {
        cardsHtml += createCardElement(card, true).outerHTML;
      }
      handHtml = `<div class="player-hand-cards">${cardsHtml}</div>`;
    } else if (!isFolded && player.id !== state.playerId) {
      // 其他人显示牌背
      handHtml = `<div class="player-hand-cards">
        <div class="card-back" style="width:30px;height:42px"></div>
        <div class="card-back" style="width:30px;height:42px"></div>
      </div>`;
    }

    const betDisplay = player.currentBet > 0 ? `<div class="player-bet-chip">${player.currentBet}</div>` : '';

    seat.innerHTML = `
      ${betDisplay}
      <div class="player-avatar" style="background:${isMe ? '#e2b714' : color}">
        ${player.name.charAt(0)}
      </div>
      <div class="player-name">${player.name}${isMe ? ' (我)' : ''}${isDealer ? ' 🎯' : ''}</div>
      <div class="player-chip-count">💎 ${player.chips}</div>
      ${handHtml}
    `;

    container.appendChild(seat);
  }
}

/**
 * 更新我的手牌显示
 */
function updateMyCards() {
  const container = dom.handCards();
  container.innerHTML = '';

  if (!state.myCards || state.myCards.length === 0) {
    // 显示牌背
    container.appendChild(createCardBack());
    container.appendChild(createCardBack());
    return;
  }

  for (const card of state.myCards) {
    container.appendChild(createCardElement(card));
  }
}

/**
 * 更新操作按钮
 */
function updateActionButtons() {
  const gs = state.gameState;
  if (!gs || !state.isMyTurn) {
    resetActionButtons();
    return;
  }

  const actions = gs.availableActions || [];
  const me = gs.players?.find(p => p.id === state.playerId);
  if (!me) return;

  dom.btnFold().disabled = false;

  dom.btnCheck().disabled = !actions.includes('check');
  dom.btnCall().disabled = !actions.includes('call');
  dom.btnRaise().disabled = !actions.includes('raise');

  // 全下
  dom.btnAllin().disabled = false;

  // 更新跟注显示
  if (actions.includes('call')) {
    const callAmount = gs.currentBet - me.currentBet;
    dom.btnCall().textContent = `跟注 ${callAmount}`;
  } else {
    dom.btnCall().textContent = '跟注';
  }

  // 更新加注滑块
  if (actions.includes('raise') && gs.raiseMin && gs.raiseMax) {
    const slider = dom.raiseSlider();
    slider.min = gs.raiseMin;
    slider.max = gs.raiseMax;
    slider.value = Math.min(gs.raiseMin + 20, gs.raiseMax);
    dom.raiseAmountDisplay().textContent = slider.value;
  }
}

function resetActionButtons() {
  dom.btnFold().disabled = true;
  dom.btnCheck().disabled = true;
  dom.btnCall().disabled = true;
  dom.btnRaise().disabled = true;
  dom.btnAllin().disabled = true;
  dom.raiseControl().style.display = 'none';
  state.raiseSliderVisible = false;
}

/**
 * 显示结果弹窗
 */
function showResultModal(msg) {
  const modal = dom.resultModal();
  const winner = msg.winner;

  if (!winner) return;

  dom.resultTitle().textContent = '🏆 牌局结束';
  dom.resultDetails().innerHTML = `
    <strong>${winner.name}</strong> 赢得 ${winner.winAmount} 筹码！<br>
    手牌: ${winner.handName || '未知'}
  `;

  // 显示获胜手牌
  const cardsContainer = dom.resultCards();
  cardsContainer.innerHTML = '';
  if (winner.cards) {
    for (const card of winner.cards) {
      cardsContainer.appendChild(createCardElement(card));
    }
  }

  // 是否显示下一局按钮
  const isHost = state.playerId === state.gameState?.players?.find(p => p.id === state.playerId)?.id || state.isHost;
  if (isHost) {
    dom.btnNextHand().textContent = '下一局';
    dom.btnNextHand().style.display = 'block';
  } else {
    dom.btnNextHand().textContent = '等待房主开始下一局...';
    dom.btnNextHand().style.display = 'block';
    dom.btnNextHand().disabled = true;
  }

  modal.style.display = 'flex';
}

function showPotResultModal(msg) {
  const modal = dom.resultModal();
  const pots = msg.pots;

  if (!pots || pots.length === 0) return;

  dom.resultTitle().textContent = '🏆 牌局结束';

  let detailsHtml = '';
  let allCards = [];
  for (const pot of pots) {
    const potType = pot.isSidePot ? '边池' : '主池';
    for (const w of pot.winners) {
      detailsHtml += `<strong>${w.name}</strong> 以 ${w.handName} 赢得 ${potType} ${w.winAmount} 筹码<br>`;
      if (w.cards) allCards = [...allCards, ...w.cards];
    }
  }

  dom.resultDetails().innerHTML = detailsHtml;

  // 最好的人显示手牌
  const bestWinner = pots[0]?.winners[0];
  const cardsContainer = dom.resultCards();
  cardsContainer.innerHTML = '';
  if (bestWinner?.cards) {
    for (const card of bestWinner.cards) {
      cardsContainer.appendChild(createCardElement(card));
    }
  }

  const isHost = state.playerId === state.gameState?.players?.find(p => p.id === state.playerId)?.id || state.isHost;
  dom.btnNextHand().textContent = isHost ? '下一局' : '等待房主开始下一局...';
  dom.btnNextHand().style.display = 'block';
  dom.btnNextHand().disabled = !isHost;

  modal.style.display = 'flex';
}

function hideResultModal() {
  dom.resultModal().style.display = 'none';
}

// ============== WebSocket 发送 ==============
function send(msg) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(msg));
  }
}

// ============== 事件绑定 ==============

// 大厅选项卡
dom.tabs().forEach(tab => {
  tab.addEventListener('click', () => {
    dom.tabs().forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const targetId = tab.dataset.tab;
    document.getElementById('create-form').style.display = targetId === 'create' ? 'block' : 'none';
    document.getElementById('join-form').style.display = targetId === 'join' ? 'block' : 'none';
  });
});

// 创建房间
dom.btnCreate().addEventListener('click', () => {
  const name = dom.createName().value.trim();
  if (!name) {
    showLobbyError('请输入昵称');
    return;
  }
  state.playerName = name;
  send({ type: 'create_room', playerName: name });
  dom.btnCreate().disabled = true;
  setTimeout(() => { dom.btnCreate().disabled = false; }, 2000);
});

// 加入房间
dom.btnJoin().addEventListener('click', () => {
  const name = dom.joinName().value.trim();
  const code = dom.joinCode().value.trim().toUpperCase();
  if (!name) {
    showLobbyError('请输入昵称');
    return;
  }
  if (!code || code.length !== 4) {
    showLobbyError('请输入4位房间号');
    return;
  }
  state.playerName = name;
  send({ type: 'join_room', roomCode: code, playerName: name });
  dom.btnJoin().disabled = true;
  setTimeout(() => { dom.btnJoin().disabled = false; }, 2000);
});

// 回车键触发
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const createForm = document.getElementById('create-form');
    const joinForm = document.getElementById('join-form');
    if (createForm.style.display !== 'none') {
      dom.btnCreate().click();
    } else {
      dom.btnJoin().click();
    }
  }
});

// 行动按钮
dom.btnFold().addEventListener('click', () => {
  send({ type: 'player_action', action: 'fold' });
  state.isMyTurn = false;
  resetActionButtons();
});

dom.btnCheck().addEventListener('click', () => {
  send({ type: 'player_action', action: 'check' });
  state.isMyTurn = false;
  resetActionButtons();
});

dom.btnCall().addEventListener('click', () => {
  send({ type: 'player_action', action: 'call' });
  state.isMyTurn = false;
  resetActionButtons();
});

dom.btnRaise().addEventListener('click', () => {
  if (state.raiseSliderVisible) {
    dom.raiseControl().style.display = 'none';
    state.raiseSliderVisible = false;
  } else {
    const gs = state.gameState;
    if (gs && gs.raiseMin && gs.raiseMax) {
      dom.raiseSlider().min = gs.raiseMin;
      dom.raiseSlider().max = gs.raiseMax;
      dom.raiseSlider().value = String(Math.min(gs.raiseMin + 40, gs.raiseMax));
      dom.raiseAmountDisplay().textContent = dom.raiseSlider().value;
    }
    dom.raiseControl().style.display = 'flex';
    state.raiseSliderVisible = true;
  }
});

dom.raiseSlider().addEventListener('input', () => {
  dom.raiseAmountDisplay().textContent = dom.raiseSlider().value;
});

dom.btnConfirmRaise().addEventListener('click', () => {
  const amount = parseInt(dom.raiseSlider().value);
  send({ type: 'player_action', action: 'raise', amount });
  state.isMyTurn = false;
  dom.raiseControl().style.display = 'none';
  state.raiseSliderVisible = false;
  resetActionButtons();
});

dom.btnCancelRaise().addEventListener('click', () => {
  dom.raiseControl().style.display = 'none';
  state.raiseSliderVisible = false;
});

dom.btnAllin().addEventListener('click', () => {
  send({ type: 'player_action', action: 'all_in' });
  state.isMyTurn = false;
  resetActionButtons();
});

// 下一局按钮
dom.btnNextHand().addEventListener('click', () => {
  send({ type: 'next_hand' });
  hideResultModal();
});

// 邀请
dom.btnInvite().addEventListener('click', () => {
  dom.inviteCodeDisplay().textContent = state.roomCode;
  dom.inviteModal().style.display = 'flex';
});

dom.btnCloseInvite().addEventListener('click', () => {
  dom.inviteModal().style.display = 'none';
});

// 离开
dom.btnLeave().addEventListener('click', () => {
  if (confirm('确定离开房间？')) {
    window.location.reload();
  }
});

// 开始游戏
dom.btnStartGame().addEventListener('click', () => {
  send({ type: 'start_game' });
  dom.btnStartGame().disabled = true;
});

// 点击弹窗外部关闭
dom.inviteModal().addEventListener('click', (e) => {
  if (e.target === dom.inviteModal()) {
    dom.inviteModal().style.display = 'none';
  }
});

// ============== 初始化 ==============
document.addEventListener('DOMContentLoaded', () => {
  connect();

  // 生成随机访客名
  const names = ['扑克侠', '小赌神', '牌王', '老司机', '新手', '好运来', '大鲨鱼', '小可爱', '冷面赌神', '欢乐豆'];
  const randomName = names[Math.floor(Math.random() * names.length)] + Math.floor(Math.random() * 100);
  dom.createName().value = randomName;
  dom.joinName().value = randomName;
});
