import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  createDispatchLog,
  deleteDispatchLogByOwner,
  deleteStationThresholdByUser,
  getIncidentScenarioSummaryByUser,
  listDispatchLogsByUser,
  listStationThresholdsByUser,
  listStationWatchlistsByUser,
  upsertStationThreshold,
  upsertStationWatchlist,
} from './src/db/queries.ts';
import { runOpsCopilotChat } from './src/lib/gemini.ts';
import {
  buildScenarioChartData,
  validateChatPayload,
  validateIncidentPayload,
  validateStationThresholdPayload,
  validateWatchlistPayload,
} from './src/utils/telemetry.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'jalansmart-my' });
  });

  app.get('/api/incidents/summary', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser;
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      const rows = await getIncidentScenarioSummaryByUser(dbUser.id);
      const summary = buildScenarioChartData(rows);
      res.json(summary);
    } catch (error) {
      console.error('Failed to summarize dispatch logs:', error);
      res.status(500).json({ error: 'Failed to load incident scenario summary.' });
    }
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const validated = validateChatPayload(req.body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const telemetryDigest =
        typeof req.body?.telemetryDigest === 'string'
          ? req.body.telemetryDigest.trim().slice(0, 600)
          : undefined;

      const result = await runOpsCopilotChat({
        ...validated.data,
        telemetryDigest,
      });
      res.json(result);
    } catch (error) {
      console.error('Gemini chat endpoint failed:', error);
      const rawMessage =
        error instanceof Error ? error.message : 'Unable to reach Gemini Ops Copilot.';
      if (rawMessage.includes('RESOURCE_EXHAUSTED') || rawMessage.includes('"code":429')) {
        res.status(429).json({
          error: 'Gemini API rate limit reached. Please wait a moment and try again.',
        });
        return;
      }
      if (rawMessage.includes('GEMINI_API_KEY') || rawMessage.includes('PERMISSION_DENIED')) {
        res.status(503).json({
          error: 'Gemini API access is not configured on the server right now.',
        });
        return;
      }
      res.status(500).json({ error: 'Unable to generate a Gemini response right now.' });
    }
  });

  app.get('/api/incidents', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser;
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      const logs = await listDispatchLogsByUser(dbUser.id);
      res.json({ incidents: logs });
    } catch (error) {
      console.error('Failed to list dispatch logs:', error);
      res.status(500).json({ error: 'Failed to load saved dispatch logs.' });
    }
  });

  app.post('/api/incidents', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser;
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      const validated = validateIncidentPayload(req.body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const created = await createDispatchLog({
        userId: dbUser.id,
        ...validated.data,
      });
      res.status(201).json({ incident: created });
    } catch (error) {
      console.error('Failed to create dispatch log:', error);
      res.status(500).json({ error: 'Failed to save dispatch log.' });
    }
  });

  app.delete('/api/incidents/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser;
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      const id = Number.parseInt(String(req.params.id), 10);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid incident ID.' });
        return;
      }
      const deleted = await deleteDispatchLogByOwner(id, dbUser.id);
      if (!deleted) {
        res.status(404).json({ error: 'Dispatch log not found.' });
        return;
      }
      res.json({ deletedId: deleted.id });
    } catch (error) {
      console.error('Failed to delete dispatch log:', error);
      res.status(500).json({ error: 'Failed to delete dispatch log.' });
    }
  });

  app.get('/api/watchlists', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser;
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      const watchlists = await listStationWatchlistsByUser(dbUser.id);
      res.json({ watchlists });
    } catch (error) {
      console.error('Failed to load station watchlists:', error);
      res.status(500).json({ error: 'Failed to load station watchlists.' });
    }
  });

  app.put('/api/watchlists/:stationKey', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser;
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      const stationKey = String(req.params.stationKey || '').trim().toUpperCase();
      const validated = validateWatchlistPayload({
        stationKey,
        customAlertLevelM: req.body?.customAlertLevelM,
        notes: req.body?.notes,
      });
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const saved = await upsertStationWatchlist(
        dbUser.id,
        validated.data.stationKey,
        validated.data.customAlertLevelM,
        validated.data.notes,
      );
      res.json({ watchlist: saved });
    } catch (error) {
      console.error('Failed to save station watchlist:', error);
      res.status(500).json({ error: 'Failed to save station threshold.' });
    }
  });

  app.get('/api/stations/thresholds', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser;
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      const thresholds = await listStationThresholdsByUser(dbUser.id);
      res.json({ thresholds });
    } catch (error) {
      console.error('Failed to load station danger thresholds:', error);
      res.status(500).json({ error: 'Failed to load station danger thresholds.' });
    }
  });

  app.put('/api/stations/thresholds/:stationKey', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser;
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      const stationKey = String(req.params.stationKey || '').trim().toUpperCase();
      const validated = validateStationThresholdPayload({
        stationKey,
        dangerThresholdM: req.body?.dangerThresholdM ?? req.body?.danger_threshold_m,
      });
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const saved = await upsertStationThreshold(
        dbUser.id,
        validated.data.stationKey,
        validated.data.dangerThresholdM,
      );
      res.json({ threshold: saved });
    } catch (error) {
      console.error('Failed to update station danger threshold:', error);
      res.status(500).json({ error: 'Failed to persist station danger threshold.' });
    }
  });

  app.delete('/api/stations/thresholds/:stationKey', requireAuth, async (req: AuthRequest, res) => {
    try {
      const dbUser = req.dbUser;
      if (!dbUser) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      const stationKey = String(req.params.stationKey || '').trim().toUpperCase();
      if (!/^[A-Z0-9_]{2,40}$/.test(stationKey)) {
        res.status(400).json({ error: 'Invalid station key.' });
        return;
      }
      const deleted = await deleteStationThresholdByUser(dbUser.id, stationKey);
      res.json({ resetStationKey: deleted?.stationKey ?? stationKey });
    } catch (error) {
      console.error('Failed to reset station danger threshold:', error);
      res.status(500).json({ error: 'Failed to reset station danger threshold.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // HMR and WebSockets are disabled in this preview environment.
    // Serve a lightweight /@vite/client shim before vite.middlewares so CSS modules
    // and dev helpers continue to work without attempting a doomed WebSocket handshake.
    const viteClientNoWsShim = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`;
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(viteClientNoWsShim);
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JalanSmart MY server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
