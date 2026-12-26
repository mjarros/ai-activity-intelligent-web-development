import path from 'node:path';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { ErroDeUso } from './erros.js';

const RAIZ = path.join(import.meta.dirname, '..');
const MAX_CARACTERES = 1000;
const MAX_POR_CONVERSA = 10;
const OCIOSIDADE_MS = 30 * 60_000;
const HOSTS_LOCAIS = new Set(['localhost', '127.0.0.1']);

const CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

export function criarApp({ provedor, limitePerguntas, demo = false }) {
  const app = express();
  const conversas = new Map(); // id -> { conversa, perguntas, ocupada, usadaEm }
  let perguntasFeitas = 0;

  app.disable('x-powered-by');

  app.use((req, res, next) => {
    // Impede que outro site aponte um domínio para esta máquina e use a cota.
    if (!HOSTS_LOCAIS.has(req.hostname)) return res.status(403).json({ erro: 'Acesso apenas local.' });
    res.set({
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });

  app.use(express.static(path.join(RAIZ, 'public')));
  app.get('/vendor/marked.js', (_req, res) =>
    res.sendFile('node_modules/marked/lib/marked.esm.js', { root: RAIZ }));
  app.get('/vendor/purify.js', (_req, res) =>
    res.type('text/javascript').sendFile('node_modules/dompurify/dist/purify.es.mjs', { root: RAIZ }));

  // Só aceita application/json, o que também bloqueia envios vindos de outros sites.
  app.use('/api', express.json({ limit: '16kb' }));

  app.get('/api/config', (_req, res) => {
    res.json({ demo, maxCaracteres: MAX_CARACTERES, restantes: limitePerguntas - perguntasFeitas });
  });

  app.post('/api/perguntas', async (req, res) => {
    const pergunta = typeof req.body?.pergunta === 'string' ? req.body.pergunta.trim() : '';
    if (!pergunta) throw new ErroDeUso('Digite uma pergunta.', 400);
    if (pergunta.length > MAX_CARACTERES) {
      throw new ErroDeUso(`A pergunta passou de ${MAX_CARACTERES} caracteres.`, 400);
    }
    if (perguntasFeitas >= limitePerguntas) {
      throw new ErroDeUso('O limite de perguntas foi atingido. Reinicie o servidor para continuar.', 429);
    }

    let id = req.body.conversa;
    let registro;
    if (id) {
      registro = conversas.get(id);
      if (!registro) throw new ErroDeUso('Esta conversa expirou. Faça uma nova busca.', 404);
      if (registro.ocupada) throw new ErroDeUso('Espere a resposta anterior terminar.', 409);
      if (registro.perguntas >= MAX_POR_CONVERSA) {
        throw new ErroDeUso('Esta conversa chegou ao limite. Faça uma nova busca.', 429);
      }
      registro.ocupada = true;
    }

    perguntasFeitas += 1;
    let desconectou = false;
    res.on('close', () => {
      if (res.writableFinished) return;
      desconectou = true;
      registro?.conversa.cancelar().catch(() => {});
    });

    // Uma linha de JSON por evento (NDJSON).
    const enviar = (evento) => {
      if (!desconectou) res.write(`${JSON.stringify(evento)}\n`);
    };
    res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
    res.flushHeaders();

    try {
      if (!registro) {
        const conversa = await provedor.abrirConversa();
        id = randomUUID();
        registro = { conversa, perguntas: 0, ocupada: true, usadaEm: Date.now() };
        conversas.set(id, registro);
      }
      enviar({ tipo: 'inicio', conversa: id });
      if (!desconectou) {
        registro.perguntas += 1;
        const uso = await registro.conversa.perguntar(pergunta, (texto) =>
          enviar({ tipo: 'texto', texto }));
        enviar({ tipo: 'fim', uso, restantes: limitePerguntas - perguntasFeitas });
      }
    } catch (erro) {
      if (!(erro instanceof ErroDeUso)) console.error(erro);
      enviar({
        tipo: 'erro',
        mensagem: erro instanceof ErroDeUso ? erro.message : 'Ocorreu um erro no servidor.',
      });
    } finally {
      if (registro) {
        registro.ocupada = false;
        registro.usadaEm = Date.now();
      }
      res.end();
    }
  });

  app.delete('/api/conversas/:id', async (req, res) => {
    await descartar(req.params.id);
    res.status(204).end();
  });

  app.use('/api', (_req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));

  app.use((erro, _req, res, _next) => {
    const status = erro.status ?? 500;
    if (status >= 500) console.error(erro);
    res.status(status).json({
      erro: erro instanceof ErroDeUso ? erro.message : 'Não foi possível processar o pedido.',
    });
  });

  async function descartar(id) {
    const registro = conversas.get(id);
    if (!registro) return;
    conversas.delete(id);
    if (registro.ocupada) await registro.conversa.cancelar().catch(() => {});
    await registro.conversa.fechar().catch((erro) => console.error('Falha ao fechar conversa:', erro.message));
  }

  setInterval(() => {
    const limite = Date.now() - OCIOSIDADE_MS;
    for (const [id, registro] of conversas) {
      if (!registro.ocupada && registro.usadaEm < limite) descartar(id);
    }
  }, 60_000).unref();

  return app;
}
