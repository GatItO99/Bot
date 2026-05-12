# Bot WhatsApp - Hundir la Flota

## Instalación (Termux)

```bash
pkg update && pkg install nodejs
git clone <repo>
cd Bot
npm install
node index.js
```

## Inicio de sesión por número (sin QR)

Al ejecutar el bot por primera vez pedirá tu número con código de país.
Ejemplo: `573001234567`

Luego aparece un código de 8 dígitos → WhatsApp → Dispositivos vinculados → Vincular con número de teléfono.

---

## Comandos

### En grupos

| Comando | Descripción |
|---|---|
| `/batalla ships:3 size:8 attacks:1 time:20:00` | Configura e inicia registro de partida |
| `/iniciar` | Inicia la partida con los jugadores registrados |
| `@jugador B5` | Ataca la casilla B5 del jugador mencionado |
| `/pay 1000 premio` | Edita el mensaje citado con recibo de pago |

### En privado (DM del bot)

| Mensaje | Descripción |
|---|---|
| `/registrar <groupJid>` | Inicia el registro en la partida del grupo |
| `B3` (coordenada) | Coloca un barco en esa casilla |

---

## Flujo del juego

1. Admin usa `/batalla` en el grupo con los parámetros deseados.
2. Jugadores van al privado del bot y envían `/registrar <groupJid>`.
3. Bot pide coordenadas de barcos una a una en privado y confirma cada una.
4. Al completar todos los barcos, el bot notifica al grupo que el jugador está listo.
5. Admin usa `/iniciar` cuando todos estén listos.
6. En cada turno el atacante menciona a su objetivo y escribe la coordenada (ej: @nombre B5).
7. El juego avanza ronda a ronda hasta que quede 1 jugador con barcos.

---

## /pay

Responde a cualquier mensaje en el grupo o privado y escribe:
```
/pay 1000 premio de batalla
```

El bot edita ese mensaje citado con el formato de pago decorado (no envía mensaje nuevo).
