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

async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState('./auth_info');
  const { version } = await fetchLatestBaileysVersion();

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

  // Phone-number pairing (Termux friendly — no QR needed)
  if (!sock.authState.creds.registered) {
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('📱 VINCULACIÓN POR NÚMERO DE TELÉFONO');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('Formato: código de país + número SIN ceros al inicio');
    console.log('  Perú:      51987654321  (código 51 + 9 dígitos)');
    console.log('  Colombia:  573001234567 (código 57 + 10 dígitos)');
    console.log('  México:    521234567890 (código 52 + 10 dígitos)');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

    let sanitized = '';
    while (true) {
      const phoneNumber = await askQuestion('Número (solo dígitos, ej Perú: 51987654321): ');
      sanitized = phoneNumber.replace(/[^0-9]/g, '');
      if (sanitized.length >= 10 && sanitized.length <= 15) break;
      console.log(`❌ Número inválido (${sanitized.length} dígitos). Inténtalo de nuevo.\n`);
    }

    console.log(`\n✅ Solicitando código para: +${sanitized}`);
    const code = await sock.requestPairingCode(sanitized);
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`🔑 TU CÓDIGO: ${code}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('Pasos en WhatsApp:');
    console.log('  1. Abre WhatsApp en tu celular');
    console.log('  2. Menú (⋮) → Dispositivos vinculados');
    console.log('  3. Vincular con número de teléfono');
    console.log('  4. Ingresa el código de arriba\n');
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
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

      // Extract message text
      const msgContent = msg.message;
      const text =
        msgContent.conversation ||
        msgContent.extendedTextMessage?.text ||
        msgContent.imageMessage?.caption ||
        msgContent.videoMessage?.caption ||
        '';

      if (!text) continue;

      const lowerText = text.toLowerCase().trim();

      // ── Private chat: registration flow ──────────────────────────────────
      if (isPrivate) {
        const handled = await handlePrivateRegistration(sock, msg, senderJid, text);
        if (handled) continue;
      }

      // ── Group commands ────────────────────────────────────────────────────
      if (isGroup) {
        // /batalla command
        if (lowerText.startsWith('/batalla')) {
          await handleBatalla(sock, msg, chatJid, text);
          continue;
        }

        // /iniciar command
        if (lowerText === '/iniciar') {
          await handleIniciar(sock, msg, chatJid);
          continue;
        }

        // /pay command (must be a reply)
        if (lowerText.startsWith('/pay ')) {
          const quotedMsg = msg.message?.extendedTextMessage?.contextInfo;
          await handlePay(sock, msg, senderJid, text, quotedMsg);
          continue;
        }

        // Attack detection: message with mention + coordinate while game is active
        if (games.has(chatJid) && games.get(chatJid).started) {
          const mentions = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
          if (mentions.length === 1) {
            // Extract coordinate from text (any word matching cell pattern)
            const coordMatch = text.match(/\b([A-Za-z]\d{1,2})\b/);
            if (coordMatch) {
              await handleAttack(sock, msg, chatJid, senderJid, mentions[0], coordMatch[1]);
              continue;
            }
          }
        }
      }

      // /pay in private (if replying to a message)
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
