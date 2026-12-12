import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  createApiApp,
  ensurePendingSyncLoop,
  getAdminCashfreePayload,
  getAdminPixelPayload,
  getPublicGatewayPayload,
  parseCookieHeader,
  registerRealtimeHooks,
  verifyAdminToken,
} from './apiApp.ts';

interface RealtimeSocket {
  ws: WebSocket;
  isAdmin: boolean;
  orderRefs: Set<string>;
  chatPhones: Set<string>;
}

const PORT = Number(process.env.PORT || 3000);
const clients = new Set<RealtimeSocket>();

function sendWs(ws: WebSocket, event: string, data: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ event, data }));
  }
}

registerRealtimeHooks({
  onGatewayUpdated(pub, adm, admPixel) {
    for (const c of clients) {
      sendWs(c.ws, 'gateway:updated', pub);
      if (c.isAdmin) {
        sendWs(c.ws, 'admin:cashfree_updated', adm);
        sendWs(c.ws, 'admin:pixel_updated', admPixel);
      }
    }
  },
  onOrderEvent(event, order) {
    for (const c of clients) {
      if (c.isAdmin || c.orderRefs.has(order.ref)) {
        sendWs(c.ws, event, order);
      }
    }
  },
  onChatMessage(msg) {
    for (const c of clients) {
      if (c.isAdmin || c.chatPhones.has(msg.phone)) {
        sendWs(c.ws, 'chat:message', msg);
      }
    }
  },
  onProductsUpdated(products, categories) {
    for (const c of clients) {
      sendWs(c.ws, 'products:updated', { products, categories });
    }
  },
});

async function startServer() {
  const app = createApiApp();
  const server = http.createServer(app);

  // WebSocket server mounted on the same HTTP server (port 3000)
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', async (ws, req) => {
    const client: RealtimeSocket = {
      ws,
      isAdmin: false,
      orderRefs: new Set<string>(),
      chatPhones: new Set<string>(),
    };
    clients.add(client);

    sendWs(ws, 'gateway:updated', getPublicGatewayPayload());

    try {
      const cookies = parseCookieHeader(req.headers.cookie);
      const cookieTok = String(cookies.kz_admin_sess || '').trim();
      if (cookieTok && (await verifyAdminToken(cookieTok))) {
        client.isAdmin = true;
        sendWs(ws, 'admin:cashfree_updated', getAdminCashfreePayload());
        sendWs(ws, 'admin:pixel_updated', getAdminPixelPayload());
      }
    } catch {
      // ignore cookie auth error on socket upgrade
    }

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg?.type === 'auth:admin' && typeof msg.token === 'string') {
          const ok = await verifyAdminToken(msg.token);
          if (ok) {
            client.isAdmin = true;
            sendWs(ws, 'admin:cashfree_updated', getAdminCashfreePayload());
            sendWs(ws, 'admin:pixel_updated', getAdminPixelPayload());
          }
        } else if (msg?.type === 'subscribe:order' && typeof msg.orderRef === 'string') {
          client.orderRefs.add(msg.orderRef.trim());
        } else if (msg?.type === 'subscribe:chat' && typeof msg.phone === 'string') {
          const clean = msg.phone.replace(/\D+/g, '').slice(-10);
          if (/^[6-9]\d{9}$/.test(clean)) client.chatPhones.add(clean);
        }
      } catch {
        // ignore malformed frames
      }
    });

    ws.on('close', () => {
      clients.delete(client);
    });
  });

  const assetsDir = path.resolve(
    process.cwd(),
    process.env.NODE_ENV === 'production' ? 'dist/assets' : 'public/assets'
  );
  app.use(
    '/assets',
    express.static(assetsDir, {
      maxAge: '365d',
      immutable: true,
    })
  );

  if (process.env.NODE_ENV !== 'production') {
    const vite = await import('vite');
    const viteServer = await vite.createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        maxAge: '365d',
        immutable: true,
        setHeaders(res, filePath) {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`KidsZoon full-stack server running on http://0.0.0.0:${PORT}`);
    ensurePendingSyncLoop();
  });
}

startServer();
