import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  isJidGroup,
  isJidUser
} from '@whiskeysockets/baileys';
import pino from 'pino';
import readline from 'readline';
import { handleBatalla, handlePrivateRegistration, handleIniciar, handleAttack } from './handlers/batalla.js';
import { handlePay } from './handlers/pay.js';
import { games } from './game/battleship.js';

const logger = pino({ level: 'silent' });

async function askQuestion(query) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(query, ans => { rl.close(); resolve(ans.trim()); }));
}

async function askPhoneNumber() {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('📱 VINCULACIÓN POR NÚMERO DE TELÉFONO');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('Formato: código de país + número SIN el 0 inicial');
  console.log('  Perú:      51987654321  (51 + 9 dígitos)');
  console.log('  Colombia:  573001234567 (57 + 10 dígitos)');
  console.log('  México:    521234567890 (52 + 10 dígitos)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  while (true) {
    const input = await askQuestion('Número (solo dígitos, ej Perú: 51987654321): ');
    const sanitized = input.replace(/[^0-9]/g, '');
    if (sanitized.length >= 10 && sanitized.length <= 15) return sanitized;
    console.log(`❌ Número inválido (${sanitized.length} dígitos). Inténtalo de nuevo.\n`);
  }
}

async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_info');
  const { version } = await fetchLatestBaileysVersion();

  // Ask for number BEFORE creating the socket so it's ready when needed
  let pendingPhone = null;
  if (!state.creds.registered) {
    pendingPhone = await askPhoneNumber();
  }

  const sock = makeWASocket({
    version,
    logger,
    printQRInTerminal: false,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger)
    },
    browser: ['Bot Batalla Naval', 'Chrome', '120.0.0'],
    syncFullHistory: false,
    markOnlineOnConnect: false
  });

  sock.ev.on('creds.update', saveCreds);

  // Request pairing code when the socket signals it's ready (qr event)
  // This is the correct timing — before 'qr' fires the socket isn't ready
  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    // qr event fires when WhatsApp is ready to authenticate — use pairing code instead
    if (qr && pendingPhone) {
      try {
        console.log(`\n⏳ Solicitando código para: +${pendingPhone} ...`);
        const code = await sock.requestPairingCode(pendingPhone);
        pendingPhone = null; // Prevent duplicate requests on reconnect
        console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        console.log(`🔑 TU CÓDIGO: ${code}`);
        console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
        console.log('Pasos en WhatsApp:');
        console.log('  1. Abre WhatsApp en tu celular');
        console.log('  2. Menú (⋮) → Dispositivos vinculados');
        console.log('  3. Vincular con número de teléfono');
        console.log('  4. Ingresa el código de arriba\n');
      } catch (err) {
        console.error('❌ Error al solicitar código:', err.message);
        console.log('Asegúrate de que el número sea correcto y vuelve a intentarlo.');
        process.exit(1);
      }
    }

    if (connection === 'close') {
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      console.log('Conexión cerrada. Reconectando:', shouldReconnect);
      if (shouldReconnect) connectToWhatsApp();
    } else if (connection === 'open') {
      console.log('✅ Bot conectado exitosamente');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const msg of messages) {
      if (msg.key.fromMe) continue;
      if (!msg.message) continue;

      const chatJid = msg.key.remoteJid;
      const senderJid = msg.key.participant || msg.key.remoteJid;
      const isGroup = isJidGroup(chatJid);
      const isPrivate = isJidUser(chatJid);

      const msgContent = msg.message;
      const text =
        msgContent.conversation ||
        msgContent.extendedTextMessage?.text ||
        msgContent.imageMessage?.caption ||
        msgContent.videoMessage?.caption ||
        '';

      if (!text) continue;

      const lowerText = text.toLowerCase().trim();

      if (isPrivate) {
        const handled = await handlePrivateRegistration(sock, msg, senderJid, text);
        if (handled) continue;
      }

      if (isGroup) {
        if (lowerText.startsWith('/batalla')) {
          await handleBatalla(sock, msg, chatJid, text);
          continue;
        }

        if (lowerText === '/iniciar') {
          await handleIniciar(sock, msg, chatJid);
          continue;
        }

        if (lowerText.startsWith('/pay ')) {
          const quotedMsg = msg.message?.extendedTextMessage?.contextInfo;
          await handlePay(sock, msg, senderJid, text, quotedMsg);
          continue;
        }

        if (games.has(chatJid) && games.get(chatJid).started) {
          const mentions = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
          if (mentions.length === 1) {
            const coordMatch = text.match(/\b([A-Za-z]\d{1,2})\b/);
            if (coordMatch) {
              await handleAttack(sock, msg, chatJid, senderJid, mentions[0], coordMatch[1]);
              continue;
            }
          }
        }
      }

      if (isPrivate && lowerText.startsWith('/pay ')) {
        const quotedMsg = msg.message?.extendedTextMessage?.contextInfo;
        await handlePay(sock, msg, senderJid, text, quotedMsg);
      }
    }
  });

  return sock;
}

connectToWhatsApp().catch(err => {
  console.error('Error fatal:', err);
  process.exit(1);
});
