/**
 * 德州扑克 WebSocket 服务器
 * 管理房间、实时通信、游戏状态同步
 */

const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const { GameRoom, PHASE, DEFAULT_CHIPS } = require('./game-logic');

const app = express();
const PORT = process.env.PORT || 3000;

// 静态文件服务
app.use(express.static(path.join(__dirname, 'public')));

// 房间管理
const rooms = new Map(); // code -> GameRoom
const clientPlayerMap = new Map(); // ws -> { roomCode, playerId }

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

function broadcastToRoom(roomCode, message, excludeWs = null) {
  const room = rooms.get(roomCode);
  if (!room) return;

  const msgStr = JSON.stringify(message);

  // 通过 clientPlayerMap 找到房间内所有连接
  for (const [ws, info] of clientPlayerMap) {
    if (info.roomCode === roomCode && ws !== excludeWs && ws.readyState === 1) {
      ws.send(msgStr);
    }
  }
}

function sendToPlayer(ws, message) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(message));
  }
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  console.log('新连接建立');
  let heartbeatInterval = null;

  // 心跳
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  const handleMessage = (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      sendToPlayer(ws, { type: 'error', message: '无效的消息格式' });
      return;
    }

    const { type } = msg;

    switch (type) {
      case 'create_room': {
        const { playerName } = msg;
        if (!playerName || playerName.length < 1 || playerName.length > 12) {
          sendToPlayer(ws, { type: 'error', message: '昵称长度需要1-12个字符' });
          return;
        }

        const code = generateRoomCode();
        const room = new GameRoom(code);
        const playerId = `p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        room.addPlayer(playerId, playerName);
        rooms.set(code, room);

        clientPlayerMap.set(ws, { roomCode: code, playerId });

        sendToPlayer(ws, {
          type: 'room_created',
          roomCode: code,
          playerId,
          playerName,
          gameState: room.getState(playerId)
        });

        console.log(`房间 ${code} 已创建，玩家: ${playerName}`);
        break;
      }

      case 'join_room': {
        const { roomCode, playerName } = msg;
        if (!roomCode || !playerName) {
          sendToPlayer(ws, { type: 'error', message: '缺少房间号或昵称' });
          return;
        }

        const room = rooms.get(roomCode.toUpperCase());
        if (!room) {
          sendToPlayer(ws, { type: 'error', message: '房间不存在' });
          return;
        }

        if (room.players.length >= 9) {
          sendToPlayer(ws, { type: 'error', message: '房间已满' });
          return;
        }

        if (room.phase !== PHASE.WAITING) {
          sendToPlayer(ws, { type: 'error', message: '游戏已经开始，无法加入' });
          return;
        }

        const playerId = `p_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        room.addPlayer(playerId, playerName);
        clientPlayerMap.set(ws, { roomCode: roomCode.toUpperCase(), playerId });

        sendToPlayer(ws, {
          type: 'room_joined',
          roomCode: roomCode.toUpperCase(),
          playerId,
          playerName,
          gameState: room.getState(playerId)
        });

        // 通知其他玩家
        broadcastToRoom(roomCode.toUpperCase(), {
          type: 'player_joined',
          player: room.getPlayer(playerId).toJSON(true)
        }, ws);

        console.log(`${playerName} 加入房间 ${roomCode}`);
        break;
      }

      case 'start_game': {
        const info = clientPlayerMap.get(ws);
        if (!info) return;

        const room = rooms.get(info.roomCode);
        if (!room) return;

        const player = room.getPlayer(info.playerId);
        if (!player || player.id !== room.hostId) {
          sendToPlayer(ws, { type: 'error', message: '只有房主可以开始游戏' });
          return;
        }

        if (!room.canStart()) {
          sendToPlayer(ws, { type: 'error', message: '至少需要2名玩家' });
          return;
        }

        const result = room.startHand();
        if (result) {
          broadcastToRoom(info.roomCode, {
            type: 'game_started',
            gameState: room.getState(null, true)
          });

          // 单独给每个玩家发送底牌
          for (const p of room.players) {
            if (p.isSittingOut) continue;
            // 找到该玩家的连接
            for (const [c, ci] of clientPlayerMap) {
              if (ci.roomCode === info.roomCode && ci.playerId === p.id && c.readyState === 1) {
                sendToPlayer(c, {
                  type: 'your_cards',
                  cards: p.holeCards,
                  gameState: room.getState(p.id)
                });
              }
            }
          }
        }
        break;
      }

      case 'player_action': {
        const info = clientPlayerMap.get(ws);
        if (!info) return;

        const room = rooms.get(info.roomCode);
        if (!room) return;

        const { action, amount } = msg;
        if (!['fold', 'check', 'call', 'raise', 'all_in'].includes(action)) {
          sendToPlayer(ws, { type: 'error', message: '无效行动' });
          return;
        }

        const result = room.handleAction(info.playerId, action, amount);
        if (!result.success) {
          sendToPlayer(ws, { type: 'error', message: result.error });
          return;
        }

        // 广播行动结果
        broadcastToRoom(info.roomCode, {
          type: 'action_result',
          action: result.action,
          playerId: info.playerId,
          details: result.details,
          gameState: room.getState(null, true)
        });

        // 推进到下一个玩家，然后检查回合是否结束
        room.advanceToNextActive();

        if (room.isBettingRoundComplete()) {
          const phaseResult = room.advancePhase();

          if (phaseResult.type === 'hand_end') {
            // 牌局结束
            broadcastToRoom(info.roomCode, {
              type: 'hand_end',
              ...phaseResult,
              gameState: room.getState(null, true)
            });
            // 单独发送每位玩家的底牌
            for (const p of room.players) {
              if (p.isSittingOut) continue;
              for (const [c, ci] of clientPlayerMap) {
                if (ci.roomCode === info.roomCode && ci.playerId === p.id && c.readyState === 1) {
                  sendToPlayer(c, {
                    type: 'your_cards',
                    cards: p.holeCards
                  });
                }
              }
            }
            // 重置房间状态为等待
            room.phase = PHASE.WAITING;
            broadcastToRoom(info.roomCode, {
              type: 'phase_change',
              phase: PHASE.WAITING,
              gameState: room.getState(null, true)
            });
          } else if (phaseResult.type === 'showdown') {
            broadcastToRoom(info.roomCode, {
              type: 'showdown',
              ...phaseResult,
              gameState: room.getState(null, true)
            });
            // 稍后进入摊牌结果
            setTimeout(() => {
              // 分配底池
              const pots = phaseResult.pots;
              let totalWinnings = 0;
              for (const pot of pots) {
                for (const w of pot.winners) {
                  const p = room.getPlayer(w.id);
                  if (p) {
                    p.addChips(w.winAmount);
                    totalWinnings += w.winAmount;
                  }
                }
              }

              broadcastToRoom(info.roomCode, {
                type: 'hand_end',
                pots,
                totalWinnings,
                communityCards: [...room.communityCards],
                gameState: room.getState(null, true)
              });

              // 发送每人底牌
              for (const p of room.players) {
                if (p.isSittingOut) continue;
                for (const [c, ci] of clientPlayerMap) {
                  if (ci.roomCode === info.roomCode && ci.playerId === p.id && c.readyState === 1) {
                    sendToPlayer(c, {
                      type: 'your_cards',
                      cards: p.holeCards
                    });
                  }
                }
              }

              // 重置房间
              room.phase = PHASE.WAITING;
              broadcastToRoom(info.roomCode, {
                type: 'phase_change',
                phase: PHASE.WAITING,
                gameState: room.getState(null, true)
              });
            }, 4000);
          } else {
            // 进入下一阶段，发送新状态
            broadcastToRoom(info.roomCode, {
              type: 'phase_change',
              phase: phaseResult.phase,
              communityCards: phaseResult.communityCards || room.communityCards,
              gameState: room.getState(null, true)
            });
            // 通知当前行动玩家
            const currentPlayer = room.getCurrentPlayer();
            if (currentPlayer) {
              for (const [c, ci] of clientPlayerMap) {
                if (ci.roomCode === info.roomCode && ci.playerId === currentPlayer.id && c.readyState === 1) {
                  sendToPlayer(c, {
                    type: 'your_turn',
                    gameState: room.getState(currentPlayer.id)
                  });
                }
              }
            }
          }
        } else {
          // 通知下一个玩家
          const currentPlayer = room.getCurrentPlayer();
          if (currentPlayer) {
            // 通知当前玩家他的回合
            for (const [c, ci] of clientPlayerMap) {
              if (ci.roomCode === info.roomCode && ci.playerId === currentPlayer.id && c.readyState === 1) {
                sendToPlayer(c, {
                  type: 'your_turn',
                  gameState: room.getState(currentPlayer.id)
                });
              }
            }
          }
        }
        break;
      }

      case 'next_hand': {
        const info = clientPlayerMap.get(ws);
        if (!info) return;
        const room = rooms.get(info.roomCode);
        if (!room || room.phase !== PHASE.WAITING) return;

        const player = room.getPlayer(info.playerId);
        if (!player || player.id !== room.hostId) {
          sendToPlayer(ws, { type: 'error', message: '只有房主可以开始下一局' });
          return;
        }

        const activePlayers = room.players.filter(p => !p.isSittingOut);
        if (activePlayers.length < 2) {
          sendToPlayer(ws, { type: 'error', message: '至少需要2名玩家' });
          return;
        }

        const result = room.startHand();
        if (result) {
          broadcastToRoom(info.roomCode, {
            type: 'game_started',
            gameState: room.getState(null, true)
          });

          for (const p of room.players) {
            if (p.isSittingOut) continue;
            for (const [c, ci] of clientPlayerMap) {
              if (ci.roomCode === info.roomCode && ci.playerId === p.id && c.readyState === 1) {
                sendToPlayer(c, {
                  type: 'your_cards',
                  cards: p.holeCards,
                  gameState: room.getState(p.id)
                });
              }
            }
          }
        }
        break;
      }

      case 'ping': {
        ws.send(JSON.stringify({ type: 'pong' }));
        break;
      }
    }
  };

  ws.on('message', handleMessage);

  ws.on('close', () => {
    console.log('连接断开');
    const info = clientPlayerMap.get(ws);
    if (info) {
      const { roomCode, playerId } = info;
      const room = rooms.get(roomCode);
      if (room) {
        const player = room.getPlayer(playerId);
        if (player) {
          player.isSittingOut = true;
          broadcastToRoom(roomCode, {
            type: 'player_left',
            playerId,
            playerName: player.name,
            gameState: room.getState(null, true)
          });

          // 如果游戏中且当前玩家正好离开，推进回合
          if (room.phase !== PHASE.WAITING) {
            // 检查是否只剩一人
            const active = room.players.filter(p => !p.isSittingOut && !p.isFolded);
            if (active.length <= 1 && active.length > 0) {
              const result = room.endHand(active[0]);
              broadcastToRoom(roomCode, {
                type: 'hand_end',
                ...result,
                gameState: room.getState(null, true)
              });
              room.phase = PHASE.WAITING;
              broadcastToRoom(roomCode, {
                type: 'phase_change',
                phase: PHASE.WAITING,
                gameState: room.getState(null, true)
              });
            } else if (active.length > 0) {
              // 自动弃牌
              room.handleAction(playerId, 'fold');
              broadcastToRoom(roomCode, {
                type: 'action_result',
                action: 'fold',
                playerId,
                details: `${player.name} 因掉线弃牌`,
                gameState: room.getState(null, true)
              });

              if (room.isBettingRoundComplete()) {
                const phaseResult = room.advancePhase();
                if (phaseResult.type === 'hand_end') {
                  broadcastToRoom(roomCode, {
                    type: 'hand_end',
                    ...phaseResult,
                    gameState: room.getState(null, true)
                  });
                  room.phase = PHASE.WAITING;
                  broadcastToRoom(roomCode, {
                    type: 'phase_change',
                    phase: PHASE.WAITING,
                    gameState: room.getState(null, true)
                  });
                }
              }
            }
          }

          // 清理空房间
          const remainingActive = room.players.filter(p => !p.isSittingOut);
          if (remainingActive.length === 0) {
            rooms.delete(roomCode);
            console.log(`房间 ${roomCode} 已关闭（无人）`);
          }
        }
      }
      clientPlayerMap.delete(ws);
    }

    if (heartbeatInterval) clearInterval(heartbeatInterval);
  });

  // 发送连接成功消息
  sendToPlayer(ws, { type: 'connected' });
});

// WebSocket 心跳检测
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) {
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

// 周期性清理
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    // 移除长时间 inactive 的房间（这里简单处理：空房间清理）
    const activePlayers = room.players.filter(p => !p.isSittingOut);
    if (activePlayers.length === 0) {
      rooms.delete(code);
      console.log(`房间 ${code} 已清理`);
    }
  }
}, 300000); // 5分钟

server.listen(PORT, () => {
  console.log(`德州扑克服务器启动: http://localhost:${PORT}`);
  console.log(`WebSocket 服务端口: ${PORT}`);
});
