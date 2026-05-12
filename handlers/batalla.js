import {
  games, registrations, pendingRegistration,
  parseCell, startGame, getCurrentAttacker, getAliveDefenders,
  attackCell, isDefeated, nextTurn, renderBoard
} from '../game/battleship.js';

// /batalla ships:3 size:8 attacks:2 time:20:00
export async function handleBatalla(sock, msg, groupJid, text) {
  const args = {};
  const parts = text.trim().split(/\s+/);
  for (const part of parts.slice(1)) {
    const [k, v] = part.split(':');
    if (k && v) args[k.toLowerCase()] = v;
  }

  const ships = parseInt(args.ships) || 3;
  const mapSize = Math.min(Math.max(parseInt(args.size) || 8, 5), 15);
  const attacksPerRound = parseInt(args.attacks) || 1;
  const startTime = args.time || null;

  if (games.has(groupJid) && games.get(groupJid).started) {
    await sock.sendMessage(groupJid, { text: '⚓ Ya hay una partida en curso en este grupo.' });
    return;
  }

  const config = { ships, mapSize, attacksPerRound, startTime, groupJid };
  games.set(groupJid, { config, started: false });
  registrations.set(groupJid, new Map());

  let msg_text = `⚓ *HUNDIR LA FLOTA*\n`;
  msg_text += `━━━━━━━━━━━━━━━━━━\n`;
  msg_text += `🗺️ Mapa: ${mapSize}x${mapSize}\n`;
  msg_text += `🚢 Barcos por jugador: ${ships}\n`;
  msg_text += `💣 Ataques por ronda: ${attacksPerRound}\n`;
  if (startTime) msg_text += `⏰ Inicio: ${startTime}\n`;
  msg_text += `━━━━━━━━━━━━━━━━━━\n`;
  msg_text += `📩 Envíame un mensaje privado con el comando:\n`;
  msg_text += `*/registrar ${groupJid}*\n`;
  msg_text += `\npara unirte al juego y colocar tus barcos.`;

  await sock.sendMessage(groupJid, { text: msg_text });
}

// Handles private message registration flow
export async function handlePrivateRegistration(sock, msg, senderJid, text) {
  const cleanText = text.trim();

  // Step 1: /registrar <groupJid>
  if (cleanText.startsWith('/registrar ')) {
    const groupJid = cleanText.split(' ')[1]?.trim();
    if (!groupJid || !games.has(groupJid)) {
      await sock.sendMessage(senderJid, { text: '❌ No se encontró ninguna partida con ese ID de grupo.' });
      return true;
    }
    if (games.get(groupJid).started) {
      await sock.sendMessage(senderJid, { text: '❌ La partida ya comenzó, no puedes registrarte.' });
      return true;
    }

    const groupRegs = registrations.get(groupJid);
    if (groupRegs?.has(senderJid)) {
      await sock.sendMessage(senderJid, { text: '⚠️ Ya estás registrado en esa partida.' });
      return true;
    }

    const config = games.get(groupJid).config;
    pendingRegistration.set(senderJid, {
      groupJid,
      ships: config.ships,
      mapSize: config.mapSize,
      placedShips: [],
      step: 'placing'
    });

    await sock.sendMessage(senderJid, {
      text: `✅ Registrado en la partida.\n\n🗺️ Mapa ${config.mapSize}x${config.mapSize} | Barcos: ${config.ships}\n\n` +
        `Envía las coordenadas de tu barco (ej: *B3*) una a una.\n` +
        `Faltan *${config.ships}* barcos por colocar.`
    });
    return true;
  }

  // Step 2: Placing ships - coordinate input
  if (pendingRegistration.has(senderJid)) {
    const pending = pendingRegistration.get(senderJid);
    const { groupJid, ships, mapSize, placedShips } = pending;

    const cell = parseCell(cleanText, mapSize);
    if (!cell) {
      await sock.sendMessage(senderJid, {
        text: `❌ Coordenada inválida. Usa formato como *B3* (letra A-${String.fromCharCode(64 + mapSize)}, número 1-${mapSize}).`
      });
      return true;
    }

    const alreadyPlaced = placedShips.some(c => c.col === cell.col && c.row === cell.row);
    if (alreadyPlaced) {
      await sock.sendMessage(senderJid, { text: '⚠️ Ya colocaste un barco ahí. Elige otra coordenada.' });
      return true;
    }

    placedShips.push(cell);
    const remaining = ships - placedShips.length;

    if (remaining > 0) {
      await sock.sendMessage(senderJid, {
        text: `✅ Barco en *${cleanText.toUpperCase()}* colocado.\nFaltan *${remaining}* barcos.`
      });
      return true;
    }

    // All ships placed — finalize registration
    const groupMeta = await sock.groupMetadata(groupJid).catch(() => null);
    const participant = groupMeta?.participants?.find(p => p.id === senderJid);
    const name = participant?.notify || senderJid.split('@')[0];

    registrations.get(groupJid).set(senderJid, { cells: placedShips, name, confirmed: true });
    pendingRegistration.delete(senderJid);

    const coordList = placedShips.map(c =>
      `${String.fromCharCode(65 + c.col)}${c.row + 1}`
    ).join(', ');

    await sock.sendMessage(senderJid, {
      text: `🎯 *¡Todos tus barcos están colocados!*\n\nPosiciones: ${coordList}\n\n✅ Quedas registrado y listo para jugar.`
    });

    // Notify group
    await sock.sendMessage(groupJid, {
      text: `✅ @${senderJid.split('@')[0]} está listo para jugar la batalla naval.`,
      mentions: [senderJid]
    });

    return true;
  }

  return false;
}

// /iniciar - start the game manually in group
export async function handleIniciar(sock, msg, groupJid) {
  if (!games.has(groupJid) || games.get(groupJid).started) {
    await sock.sendMessage(groupJid, { text: '❌ No hay partida configurada o ya está iniciada.' });
    return;
  }

  const groupRegs = registrations.get(groupJid);
  if (!groupRegs || groupRegs.size < 2) {
    await sock.sendMessage(groupJid, { text: '⚠️ Se necesitan al menos 2 jugadores para iniciar.' });
    return;
  }

  const confirmedPlayers = new Map([...groupRegs].filter(([, v]) => v.confirmed));
  if (confirmedPlayers.size < 2) {
    await sock.sendMessage(groupJid, { text: '⚠️ No hay suficientes jugadores con barcos colocados.' });
    return;
  }

  const state = startGame(groupJid, games.get(groupJid).config, confirmedPlayers);
  const attacker = getCurrentAttacker(groupJid);
  const attackerData = state.players.get(attacker);
  const defenders = getAliveDefenders(groupJid, attacker);
  const defMentions = defenders.map(d => `@${d.split('@')[0]}`).join(', ');

  let startMsg = `⚓ *¡LA BATALLA NAVAL COMIENZA!*\n━━━━━━━━━━━━━━━━━━\n`;
  startMsg += `👥 Jugadores:\n`;
  for (const [jid, data] of state.players) {
    startMsg += `  • @${jid.split('@')[0]}\n`;
  }
  startMsg += `━━━━━━━━━━━━━━━━━━\n`;
  startMsg += `🎯 *Ronda 1*\n`;
  startMsg += `⚔️ Turno de: @${attacker.split('@')[0]}\n`;
  startMsg += `🎯 Puede atacar a: ${defMentions}\n`;
  startMsg += `💣 Ataques disponibles: ${state.config.attacksPerRound}\n\n`;
  startMsg += `Menciona a tu objetivo y envía una coordenada (ej: *@jugador B5*)`;

  await sock.sendMessage(groupJid, {
    text: startMsg,
    mentions: [attacker, ...defenders]
  });
}

// Handles attack messages: @mention coordinate
export async function handleAttack(sock, msg, groupJid, senderJid, mentionedJid, coordText) {
  const state = games.get(groupJid);
  if (!state || !state.started) return;

  const attacker = getCurrentAttacker(groupJid);
  if (senderJid !== attacker) return;

  const target = mentionedJid;
  const targetData = state.players.get(target);
  if (!targetData || !targetData.alive) {
    await sock.sendMessage(groupJid, { text: '❌ Ese jugador no está en la partida o ya fue eliminado.' });
    return;
  }
  if (target === senderJid) {
    await sock.sendMessage(groupJid, { text: '❌ No puedes atacarte a ti mismo.' });
    return;
  }

  const config = state.config;
  const cell = parseCell(coordText.trim(), config.mapSize);
  if (!cell) {
    await sock.sendMessage(groupJid, { text: `❌ Coordenada inválida. Usa formato como *B5*.` });
    return;
  }

  const result = attackCell(targetData.board, cell.col, cell.row);
  if (result === 'already') {
    await sock.sendMessage(groupJid, { text: '⚠️ Esa casilla ya fue atacada. Elige otra.' });
    return;
  }

  const cellLabel = `${String.fromCharCode(65 + cell.col)}${cell.row + 1}`;
  let resMsg = `💣 *Ronda ${state.round} - Turno de @${senderJid.split('@')[0]}*\n`;
  resMsg += `━━━━━━━━━━━━━━━━━━\n`;
  resMsg += `🎯 Atacó a @${target.split('@')[0]} en *${cellLabel}*\n`;
  resMsg += result === 'hit' ? `💥 *¡IMPACTO!* Un barco fue alcanzado.\n` : `🌊 *Agua.* Falló el disparo.\n`;

  state.attacksLeft--;

  if (isDefeated(targetData.board)) {
    targetData.alive = false;
    resMsg += `\n💀 *@${target.split('@')[0]} ha sido eliminado. Todos sus barcos hundidos.*\n`;

    const aliveCount = [...state.players.values()].filter(p => p.alive).length;
    if (aliveCount === 1) {
      const winner = [...state.players.entries()].find(([, p]) => p.alive)?.[0];
      resMsg += `\n🏆 *¡@${winner.split('@')[0]} GANA LA BATALLA NAVAL!* 🏆\n`;
      games.delete(groupJid);
      registrations.delete(groupJid);
      await sock.sendMessage(groupJid, {
        text: resMsg,
        mentions: [senderJid, target, winner]
      });
      return;
    }
  }

  const mentions = [senderJid, target];

  if (state.attacksLeft <= 0) {
    const nextState = nextTurn(groupJid);
    const nextAttacker = getCurrentAttacker(groupJid);
    const nextDefenders = getAliveDefenders(groupJid, nextAttacker);

    resMsg += `\n━━━━━━━━━━━━━━━━━━\n`;
    resMsg += `🎯 *Ronda ${nextState.round}*\n`;
    resMsg += `⚔️ Turno de: @${nextAttacker.split('@')[0]}\n`;
    resMsg += `🎯 Puede atacar a: ${nextDefenders.map(d => `@${d.split('@')[0]}`).join(', ')}\n`;
    resMsg += `💣 Ataques: ${nextState.config.attacksPerRound}`;
    mentions.push(nextAttacker, ...nextDefenders);
  } else {
    resMsg += `\n💣 Ataques restantes: ${state.attacksLeft}`;
  }

  await sock.sendMessage(groupJid, { text: resMsg, mentions: [...new Set(mentions)] });
}
