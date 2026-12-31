const http = require('http');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const QRCode = require('qrcode');

const PORT = process.env.WHATSAPP_PORT || 3001;
const AUTH_DIR = path.resolve(process.env.HOTEL_CRM_WHATSAPP_DATA || __dirname, 'auth_info_baileys');

// State management
let sock = null;
let currentQrDataUrl = null;
let connectionStatus = 'DISCONNECTED'; // 'DISCONNECTED' | 'SCAN_QR' | 'CONNECTING' | 'CONNECTED'
let connectedPhone = null;
let connectedName = null;
let isInitializing = false;
let reconnectTimer = null;
let reconnectAttempts = 0;
let cachedWaVersion = null;
const authCache = new Map(); // token -> { role, expiresAt }

const logger = pino({ level: 'silent' });

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect() {
  if (reconnectTimer || isInitializing) return;
  const delay = Math.min(4000 * Math.pow(2, reconnectAttempts), 60000);
  reconnectAttempts += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    initWhatsApp().catch((err) => {
      connectionStatus = 'DISCONNECTED';
      console.error('[WhatsApp Bridge] Reconnect error:', err?.message || err);
      scheduleReconnect();
    });
  }, delay);
}

async function initWhatsApp() {
  if (isInitializing) return;
  isInitializing = true;
  clearReconnectTimer();
  connectionStatus = 'CONNECTING';

  try {
    if (sock) {
      try {
        sock.ev.removeAllListeners();
        sock.end(undefined);
      } catch {}
      sock = null;
    }

    if (!fs.existsSync(AUTH_DIR)) {
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    if (!cachedWaVersion) {
      try {
        const latest = await fetchLatestBaileysVersion();
        cachedWaVersion = latest?.version;
      } catch {
        // Use Baileys bundled version if GitHub/WhatsApp version check fails
      }
    }

    const currentSock = makeWASocket({
      ...(cachedWaVersion ? { version: cachedWaVersion } : {}),
      auth: state,
      printQRInTerminal: false,
      logger,
      browser: ['HOTEL CRM Desktop', 'Desktop', '1.0.0'],
      syncFullHistory: false,
      connectTimeoutMs: 30000,
      keepAliveIntervalMs: 25000,
      markOnlineOnConnect: false,
    });
    sock = currentSock;

    currentSock.ev.on('creds.update', saveCreds);

    currentSock.ev.on('connection.update', async (update) => {
      if (sock !== currentSock) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        connectionStatus = 'SCAN_QR';
        try {
          currentQrDataUrl = await QRCode.toDataURL(qr, { margin: 2, scale: 7 });
        } catch (err) {
          currentQrDataUrl = null;
        }
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect =
          statusCode !== DisconnectReason.loggedOut &&
          statusCode !== DisconnectReason.connectionReplaced;

        connectionStatus = 'DISCONNECTED';
        currentQrDataUrl = null;
        connectedPhone = null;
        connectedName = null;

        if (statusCode === DisconnectReason.loggedOut) {
          // Clear auth directory on explicit logout
          try {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          } catch {}
        }

        if (shouldReconnect) {
          scheduleReconnect();
        }
      } else if (connection === 'open') {
        reconnectAttempts = 0;
        connectionStatus = 'CONNECTED';
        currentQrDataUrl = null;
        connectedPhone = currentSock?.user?.id?.split(':')[0] || currentSock?.user?.id || 'Connected';
        connectedName = currentSock?.user?.name || 'Restaurant Official';
      }
    });
  } finally {
    isInitializing = false;
  }
}

// HTTP API Server (Native Node http, zero express bloat)
const allowedOrigins = new Set(['http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost', 'http://localhost:4200', 'http://127.0.0.1:4200']);
const server = http.createServer(async (req, res) => {
  // CORS Headers for Desktop & Localhost
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) {
    res.writeHead(403).end();
    return;
  }
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, 'http://127.0.0.1');
  const bridgeSecret = process.env.WHATSAPP_BRIDGE_SECRET;
  const reqSecret = req.headers['x-bridge-secret'];
  const isInternalSend =
    req.method === 'POST' &&
    url.pathname === '/send' &&
    typeof bridgeSecret === 'string' &&
    bridgeSecret.length >= 16 &&
    typeof reqSecret === 'string' &&
    reqSecret.length === bridgeSecret.length &&
    crypto.timingSafeEqual(Buffer.from(reqSecret), Buffer.from(bridgeSecret));

  if (!isInternalSend) {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ') || auth.length < 16) {
      res.writeHead(401).end();
      return;
    }
    try {
      const now = Date.now();
      const cached = authCache.get(auth);
      let role;
      if (cached && cached.expiresAt > now) {
        role = cached.role;
      } else {
        const session = await fetch('http://127.0.0.1:3000/api/v1/auth/me', {
          headers: { Authorization: auth }, signal: AbortSignal.timeout(3000), redirect: 'error',
        });
        if (!session.ok) {
          authCache.delete(auth);
          res.writeHead(401).end();
          return;
        }
        role = String((await session.json()).data?.role || '').toUpperCase();
        authCache.set(auth, { role, expiresAt: now + 30000 });
        if (authCache.size > 32) {
          authCache.clear();
        }
      }
      if (url.pathname === '/logout' && role !== 'ADMIN') { res.writeHead(403).end(); return; }
      if (url.pathname === '/send' && !['ADMIN', 'MANAGER', 'CASHIER'].includes(role)) {
        res.writeHead(403).end();
        return;
      }
      if (url.pathname === '/status' && role !== 'ADMIN') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: connectionStatus, qr: null, phone: null, name: null }));
        return;
      }
    } catch {
      res.writeHead(503).end();
      return;
    }
  }

  // 1. GET /status — Returns connection state & active QR code
  if (req.method === 'GET' && url.pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: connectionStatus,
        qr: currentQrDataUrl,
        phone: connectedPhone,
        name: connectedName,
      })
    );
    return;
  }

  // 2. POST /send — Dispatches a text message (Bill/Receipt)
  if (req.method === 'POST' && url.pathname === '/send') {
    let body = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= 32768) body += chunk;
    });
    req.on('end', async () => {
      try {
        if (size > 32768) { res.writeHead(413).end(); return; }
        const payload = JSON.parse(body || '{}');
        let { phone, message } = payload;

        if (!phone || !message) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Phone and message are required' }));
          return;
        }

        if (connectionStatus !== 'CONNECTED' || !sock) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              success: false,
              error: 'WhatsApp is not connected. Please scan QR in Settings.',
            })
          );
          return;
        }

        // Format phone number to WhatsApp JID: 919876543210 -> 919876543210@s.whatsapp.net
        let cleanDigits = String(phone).replace(/\D/g, '');
        if (cleanDigits.length === 10) {
          cleanDigits = '91' + cleanDigits; // Default India prefix if 10 digits
        }
        const jid = `${cleanDigits}@s.whatsapp.net`;

        if (typeof sock.onWhatsApp === 'function') {
          const [exists] = await sock.onWhatsApp(cleanDigits).catch(() => [null]);
          if (exists && exists.exists === false) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: `Number +${cleanDigits} is not registered on WhatsApp.` }));
            return;
          }
        }

        const sent = await sock.sendMessage(jid, { text: message });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            messageId: sent?.key?.id,
            timestamp: sent?.messageTimestamp,
          })
        );
      } catch (err) {
        const msg = err?.message || 'Send failed';
        console.error('[WhatsApp Bridge] /send error:', err);
        const isConnErr = /connection closed|timed out|stream errored|428/i.test(msg);
        if (isConnErr) {
          connectionStatus = 'DISCONNECTED';
          scheduleReconnect();
        }
        res.writeHead(isConnErr ? 503 : 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: msg }));
      }
    });
    return;
  }

  // 3. POST /disconnect /logout — Clears saved device link & generates a fresh QR
  if (req.method === 'POST' && url.pathname === '/logout') {
    try {
      clearReconnectTimer();
      reconnectAttempts = 0;
      currentQrDataUrl = null;
      connectedPhone = null;
      connectedName = null;
      connectionStatus = 'DISCONNECTED';
      if (sock) {
        await Promise.race([
          sock.logout().catch(() => {}),
          new Promise((r) => setTimeout(r, 2000)),
        ]);
        try {
          sock.ev.removeAllListeners();
          sock.end(undefined);
        } catch {}
        sock = null;
      }
      isInitializing = false;
      try {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      } catch {}
      initWhatsApp().catch(() => {});
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, message: 'Device link cleared. Generating fresh QR.' }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Endpoint not found' }));
});

server.listen(PORT, '127.0.0.1', () => {
  initWhatsApp().catch(err => {
    connectionStatus = 'DISCONNECTED';
    console.error('[WhatsApp Bridge] Init error:', err);
  });
  console.log(`[WhatsApp Bridge] Running on http://127.0.0.1:${PORT}`);
});
