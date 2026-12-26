import assert from 'node:assert/strict';
import http from 'node:http';
import { after, test } from 'node:test';
import { criarApp } from '../src/app.js';
import { criarProvedorCopilot } from '../src/copilot.js';
import { criarProvedorDemo } from '../src/demo.js';
import { ErroDeUso } from '../src/erros.js';

const servidores = [];
after(() => servidores.forEach((s) => { s.closeAllConnections(); s.close(); }));

async function subir(opcoes = {}) {
  const app = criarApp({ provedor: criarProvedorDemo({ intervalo: 0 }), limitePerguntas: 30, ...opcoes });
  const servidor = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  servidores.push(servidor);
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const perguntar = (corpo, opcoesFetch) => fetch(`${base}/api/perguntas`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    ...opcoesFetch,
  });
  return { base, perguntar };
}

const eventos = async (res) => (await res.text()).trim().split('\n').map((l) => JSON.parse(l));

test('transmite a resposta e continua a mesma conversa', async () => {
  const { perguntar } = await subir();
  const primeira = await eventos(await perguntar({ pergunta: 'Olá' }));
  assert.equal(primeira[0].tipo, 'inicio');
  assert.equal(primeira.at(-1).tipo, 'fim');
  assert.equal(primeira.at(-1).restantes, 29);

  const segunda = await eventos(await perguntar({ pergunta: 'E depois?', conversa: primeira[0].conversa }));
  assert.equal(segunda[0].conversa, primeira[0].conversa);
  assert.match(segunda.map((e) => e.texto ?? '').join(''), /mensagem 2/);
});

test('recusa pergunta vazia, longa demais e conversa desconhecida', async () => {
  const { perguntar } = await subir();
  assert.equal((await perguntar({ pergunta: '  ' })).status, 400);
  assert.equal((await perguntar({ pergunta: 'a'.repeat(1001) })).status, 400);
  assert.equal((await perguntar({ pergunta: 'Oi', conversa: 'nao-existe' })).status, 404);
});

test('respeita o limite de perguntas', async () => {
  const { perguntar } = await subir({ limitePerguntas: 1 });
  await eventos(await perguntar({ pergunta: 'Uma' }));
  assert.equal((await perguntar({ pergunta: 'Duas' })).status, 429);
});

test('bloqueia formulários de outros sites e hosts externos', async () => {
  const { base, perguntar } = await subir();
  const res = await perguntar({ pergunta: 'Oi' }, { headers: { 'Content-Type': 'text/plain' } });
  assert.equal(res.status, 400);

  const status = await new Promise((ok, falha) => {
    http.get(`${base}/api/config`, { headers: { Host: 'site-malicioso.com' } }, (r) => {
      r.resume();
      ok(r.statusCode);
    }).on('error', falha);
  });
  assert.equal(status, 403);
});

test('cancela a geração quando o navegador desconecta', async () => {
  let cancelou;
  const cancelada = new Promise((ok) => { cancelou = ok; });
  const provedor = {
    abrirConversa: async () => ({
      perguntar: async (_texto, aoReceber) => { aoReceber('começo'); await cancelada; return {}; },
      cancelar: async () => cancelou(),
      fechar: async () => {},
    }),
  };
  const { perguntar } = await subir({ provedor });
  const controle = new AbortController();
  const res = await perguntar({ pergunta: 'Oi' }, { signal: controle.signal });
  await res.body.getReader().read();
  controle.abort();
  await cancelada;
});

// Cliente falso com a mesma forma do SDK, para testar a tradução dos eventos.
function clienteFalso({ emitir, falhar }) {
  let ouvinte;
  const chamadas = { abort: 0 };
  return {
    chamadas,
    createSession: async (config) => {
      chamadas.config = config;
      return {
        sessionId: 's1',
        on: (f) => { ouvinte = f; return () => { ouvinte = null; }; },
        sendAndWait: async () => {
          for (const e of emitir) ouvinte(e);
          if (falhar) throw new Error(falhar);
          return { data: { content: 'texto final' } };
        },
        abort: async () => { chamadas.abort += 1; },
      };
    },
  };
}

test('Copilot: junta o texto, soma o uso e não libera ferramentas', async () => {
  const falso = clienteFalso({ emitir: [
    { type: 'assistant.message_delta', data: { deltaContent: 'Olá, ' } },
    { type: 'assistant.message_delta', data: { deltaContent: 'mundo' } },
    { type: 'assistant.usage', data: { model: 'm', inputTokens: 10, outputTokens: 3 } },
  ] });
  const provedor = criarProvedorCopilot({ modelo: 'auto', criarCliente: () => falso });
  const conversa = await provedor.abrirConversa();
  let texto = '';
  const uso = await conversa.perguntar('Oi', (t) => { texto += t; });
  assert.equal(texto, 'Olá, mundo');
  assert.deepEqual(uso, { entrada: 10, saida: 3, modelo: 'm' });
  assert.deepEqual(falso.chamadas.config.availableTools, []);
});

test('Copilot: usa o texto final quando não há transmissão em partes', async () => {
  const provedor = criarProvedorCopilot({ modelo: 'auto', criarCliente: () => clienteFalso({ emitir: [] }) });
  const conversa = await provedor.abrirConversa();
  let texto = '';
  await conversa.perguntar('Oi', (t) => { texto += t; });
  assert.equal(texto, 'texto final');
});

test('Copilot: cota esgotada vira mensagem clara e interrompe a sessão', async () => {
  const falso = clienteFalso({
    emitir: [{ type: 'session.error', data: { errorType: 'quota', message: 'x' } }],
    falhar: 'quota exceeded',
  });
  const conversa = await criarProvedorCopilot({ modelo: 'auto', criarCliente: () => falso }).abrirConversa();
  await assert.rejects(conversa.perguntar('Oi', () => {}), (e) => e instanceof ErroDeUso && /cota/.test(e.message));
  assert.equal(falso.chamadas.abort, 1);
});
