// Battleship game logic - manages game state per group

export const games = new Map();        // groupJid -> GameState
export const registrations = new Map(); // groupJid -> Map<userJid, {cells, confirmed}>
export const pendingRegistration = new Map(); // userJid -> {groupJid, step, config}

export function createBoard(size) {
  return Array.from({ length: size }, () => Array(size).fill('~'));
}

export function labelCell(col, row) {
  return `${String.fromCharCode(65 + col)}${row + 1}`;
}

export function parseCell(label, size) {
  const m = label.toUpperCase().match(/^([A-Z])(\d+)$/);
  if (!m) return null;
  const col = m[1].charCodeAt(0) - 65;
  const row = parseInt(m[2]) - 1;
  if (col < 0 || col >= size || row < 0 || row >= size) return null;
  return { col, row };
}

export function renderBoard(board, revealed = false) {
  const size = board.length;
  const cols = Array.from({ length: size }, (_, i) => String.fromCharCode(65 + i));
  const header = '    ' + cols.join(' ');
  const rows = board.map((row, r) => {
    const rowNum = String(r + 1).padStart(2, ' ');
    return rowNum + ' |' + row.map(cell => {
      if (!revealed && cell === 'S') return '~';
      return cell;
    }).join(' ') + '|';
  });
  return '```\n' + header + '\n' + rows.join('\n') + '\n```';
}

export function placeShip(board, cells) {
  for (const { col, row } of cells) {
    board[row][col] = 'S';
  }
}

export function attackCell(board, col, row) {
  const cell = board[row][col];
  if (cell === 'S') {
    board[row][col] = 'X';
    return 'hit';
  } else if (cell === '~') {
    board[row][col] = 'O';
    return 'miss';
  }
  return 'already';
}

export function isDefeated(board) {
  return !board.some(row => row.includes('S'));
}

export function getGameConfig(groupJid) {
  return games.get(groupJid)?.config || null;
}

export function startGame(groupJid, config, players) {
  const playerStates = new Map();
  for (const [jid, reg] of players) {
    const board = createBoard(config.mapSize);
    for (const cell of reg.cells) {
      placeShip(board, [cell]);
    }
    playerStates.set(jid, { board, alive: true, name: reg.name });
  }

  const playerList = [...players.keys()];
  const state = {
    config,
    players: playerStates,
    order: playerList,
    currentIndex: 0,
    round: 1,
    attacksLeft: config.attacksPerRound,
    started: true,
    targetIndex: null
  };
  games.set(groupJid, state);
  return state;
}

export function nextTurn(groupJid) {
  const state = games.get(groupJid);
  if (!state) return null;

  const alivePlayers = state.order.filter(jid => state.players.get(jid)?.alive);
  if (alivePlayers.length <= 1) return null;

  const currentIdx = alivePlayers.indexOf(state.order[state.currentIndex]);
  const nextIdx = (currentIdx + 1) % alivePlayers.length;

  if (nextIdx === 0) state.round++;
  state.currentIndex = state.order.indexOf(alivePlayers[nextIdx]);
  state.attacksLeft = state.config.attacksPerRound;
  state.targetIndex = null;
  return state;
}

export function getCurrentAttacker(groupJid) {
  const state = games.get(groupJid);
  if (!state) return null;
  return state.order[state.currentIndex];
}

export function getAliveDefenders(groupJid, attackerJid) {
  const state = games.get(groupJid);
  if (!state) return [];
  return state.order.filter(jid => jid !== attackerJid && state.players.get(jid)?.alive);
}
