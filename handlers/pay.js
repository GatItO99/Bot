// /pay <amount> <concept> - edits the quoted message with payment receipt format

export async function handlePay(sock, msg, senderJid, text, quotedMsg) {
  const parts = text.trim().split(/\s+/);
  if (parts.length < 3) {
    await sock.sendMessage(senderJid.includes('@g.us') ? msg.key.remoteJid : senderJid, {
      text: '❌ Uso: */pay <cantidad> <concepto>*\nEj: /pay 1000 premio de batalla'
    });
    return;
  }

  const amount = parts[1];
  const concept = parts.slice(2).join(' ');

  if (!quotedMsg) {
    await sock.sendMessage(msg.key.remoteJid, {
      text: '❌ Debes responder a un mensaje para usar /pay.'
    });
    return;
  }

  const now = new Date();
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = now.getFullYear();
  const dateStr = `${day}/${month}/${year}`;

  // Get receiver name from quoted message sender
  const receiverJid = quotedMsg.participant || quotedMsg.key?.participant || quotedMsg.key?.remoteJid;
  const receiverNum = receiverJid ? receiverJid.split('@')[0] : 'Desconocido';

  // Get sender display name
  const chatJid = msg.key.remoteJid;
  let senderName = 'cristian';
  try {
    if (chatJid.includes('@g.us')) {
      const meta = await sock.groupMetadata(chatJid);
      const me = meta.participants.find(p => p.id === senderJid);
      if (me?.notify) senderName = me.notify;
    }
  } catch (_) {}

  const payText =
    `◈༺═━━━━━━✦━━━━━━═༻◈\n` +
    `    ⊹ ᴘᴀɢᴀᴅᴏʀ:\n` +
    `    ✧ ${senderName}✧\n` +
    `◈༺═━━━━━━✦━━━━━━═༻◈\n` +
    `    ⊹ ᴄᴏɴᴄᴇᴘᴛᴏ: ${concept}\n` +
    `    ⸦✦*${amount}*✦ ᴘᴛᴏꜱ ✦ ⸧\n` +
    `◈༺═━━━━━━✦━━━━━━═༻◈\n` +
    `    ⚘ ʀᴇᴄɪʙᴇ: ⚘ @${receiverNum}\n` +
    `    ⚜ ꜰᴇᴄʜᴀ: ${dateStr}⚜\n` +
    `◈༺═━━━━━━✦━━━━━━═༻◈`;

  // Edit the quoted message (the message that was replied to)
  const targetKey = quotedMsg.key;
  if (!targetKey) {
    await sock.sendMessage(chatJid, { text: payText, mentions: receiverJid ? [receiverJid] : [] });
    return;
  }

  await sock.sendMessage(chatJid, {
    text: payText,
    edit: targetKey,
    mentions: receiverJid ? [receiverJid] : []
  });
}
