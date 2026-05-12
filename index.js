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

  // Ask number BEFORE creating socket
  let pendingPhone = null;
  if (!state.creds.registered) {
    pendingPhone = await askPhoneNumber();
    console.log(`\n✅ Número registrado: +${pendingPhone}`);
    console.log('⏳ Conectando con WhatsApp, espera el código...\n');
  }

  const sock = makeWASocket({
    version,
    logger,
    printQRInTerminal: false,
    browser: ['Chrome (Linux)', '', ''], // required for pairing code to work
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger)
    },
    syncFullHistory: false,
    markOnlineOnConnect: false
  });

  // Request pairing code 3 seconds after socket creation (proven timing from ZyyPairing)
  if (pendingPhone) {
    setTimeout(async () => {
      try {
        if (!sock.authState.creds.registered) {
          let code = await sock.requestPairingCode(pendingPhone);
          // Format as XXXX-XXXX for easier reading
          code = code?.match(/.{1,4}/g)?.join('-') || code;
          console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
          console.log(`🔑 TU CÓDIGO: ${code}`);
          console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
          console.log('Pasos en WhatsApp:');
          console.log('  1. Abre WhatsApp en tu celular');
          console.log('  2. Menú (⋮) → Dispositivos vinculados');
          console.log('  3. Vincular con número de teléfono');
          console.log('  4. Ingresa el código  ↑ (sin guiones)\n');
        }
      } catch (err) {
        console.error('\n❌ Error al obtener código:', err.message);
        console.log('→ Borra la carpeta auth_info/ y ejecuta de nuevo: node index.js\n');
        process.exit(1);
      }
    }, 3000);
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = code !== DisconnectReason.loggedOut;
      console.log(`Conexión cerrada (código ${code}). Reconectando: ${shouldReconnect}`);
      if (shouldReconnect) connectToWhatsApp();
    } else if (connection === 'open') {
      console.log('✅ Bot conectado exitosamente a WhatsApp');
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
