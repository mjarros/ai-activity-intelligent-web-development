import { marked } from '/vendor/marked.js';
import DOMPurify from '/vendor/purify.js';

const $ = (id) => document.getElementById(id);
const busca = $('busca');
const campoBusca = $('campo-busca');
const continuar = $('continuar');
const campoContinuar = $('campo-continuar');
const areaConversa = $('conversa');

const IDEIAS = [
  'Por que o céu é azul?',
  'Qual a diferença entre let, const e var?',
  'Como funciona uma API REST?',
  'O que é um micro-frontend?',
  'Como fazer um bom café coado?',
];

let conversaAtual = null;
let pedidoAtual = null; // AbortController da resposta em andamento

DOMPurify.addHook('afterSanitizeAttributes', (no) => {
  if (no.tagName === 'A') {
    no.setAttribute('target', '_blank');
    no.setAttribute('rel', 'noopener noreferrer');
  }
});

// A resposta vem de um modelo: todo HTML é filtrado antes de entrar na página.
const paraHtml = (markdown) =>
  DOMPurify.sanitize(marked.parse(markdown), { FORBID_TAGS: ['style', 'form', 'input', 'img'] });

function mostrarRestantes(quantidade) {
  $('restantes').textContent =
    quantidade === 1 ? '1 pergunta restante' : `${quantidade} perguntas restantes`;
}

function criarTurno(pergunta) {
  const turno = document.createElement('article');
  turno.className = 'turno';
  const titulo = document.createElement('h2');
  titulo.textContent = pergunta;
  const resposta = document.createElement('div');
  resposta.className = 'resposta';
  const estado = document.createElement('p');
  estado.className = 'estado';
  estado.textContent = 'Pensando…';
  turno.append(titulo, resposta, estado);
  areaConversa.append(turno);
  return { turno, resposta, estado };
}

async function* lerEventos(corpo) {
  let resto = '';
  for await (const parte of lerTexto(corpo)) {
    const linhas = (resto + parte).split('\n');
    resto = linhas.pop();
    for (const linha of linhas) if (linha) yield JSON.parse(linha);
  }
}

async function* lerTexto(corpo) {
  const leitor = corpo.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) return;
    yield value;
  }
}

function descreverUso(uso) {
  const partes = [];
  if (uso.modelo) partes.push(`Modelo: ${uso.modelo}`);
  if (uso.entrada || uso.saida) {
    partes.push(`${uso.entrada} tokens de entrada, ${uso.saida} de saída`);
  }
  return partes.join(' · ');
}

async function perguntar(pergunta) {
  const pedido = new AbortController();
  pedidoAtual = pedido;
  $('enviar').hidden = true;
  $('parar').hidden = false;

  const { turno, resposta, estado } = criarTurno(pergunta);
  turno.scrollIntoView({ block: 'start' });

  let markdown = '';
  let quadro = 0;
  const desenhar = () => {
    quadro = 0;
    resposta.innerHTML = paraHtml(markdown);
  };

  try {
    const http = await fetch('/api/perguntas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pergunta, conversa: conversaAtual }),
      signal: pedido.signal,
    });
    if (!http.ok) throw new Error((await http.json()).erro);

    let terminou = false;
    for await (const evento of lerEventos(http.body)) {
      if (evento.tipo === 'inicio') {
        conversaAtual = evento.conversa;
      } else if (evento.tipo === 'texto') {
        markdown += evento.texto;
        estado.textContent = 'Escrevendo…';
        quadro ||= requestAnimationFrame(desenhar);
      } else if (evento.tipo === 'fim') {
        terminou = true;
        estado.textContent = descreverUso(evento.uso);
        mostrarRestantes(evento.restantes);
      } else if (evento.tipo === 'erro') {
        throw new Error(evento.mensagem);
      }
    }
    if (!terminou) throw new Error('A conexão com o servidor caiu. Tente de novo.');
  } catch (erro) {
    if (pedido.signal.aborted) {
      estado.textContent = 'Resposta interrompida.';
    } else {
      estado.classList.add('erro');
      estado.textContent =
        erro instanceof TypeError ? 'Sem conexão com o servidor. Ele está rodando?' : erro.message;
    }
  } finally {
    if (quadro) cancelAnimationFrame(quadro);
    if (markdown) desenhar();
    // Uma nova busca pode ter começado enquanto esta era cancelada.
    if (pedidoAtual === pedido) {
      pedidoAtual = null;
      $('enviar').hidden = false;
      $('parar').hidden = true;
    }
  }
}

function encerrarConversa() {
  pedidoAtual?.abort();
  if (conversaAtual) fetch(`/api/conversas/${conversaAtual}`, { method: 'DELETE' }).catch(() => {});
  conversaAtual = null;
  areaConversa.replaceChildren();
}

busca.addEventListener('submit', (evento) => {
  evento.preventDefault();
  const pergunta = campoBusca.value.trim();
  if (!pergunta) return;
  encerrarConversa();
  document.body.dataset.tela = 'respostas';
  document.title = `${pergunta} - Perguntaí`;
  campoBusca.blur();
  perguntar(pergunta);
});

continuar.addEventListener('submit', (evento) => {
  evento.preventDefault();
  const pergunta = campoContinuar.value.trim();
  if (!pergunta || pedidoAtual) return;
  campoContinuar.value = '';
  perguntar(pergunta);
});

$('parar').addEventListener('click', () => {
  pedidoAtual?.abort();
  campoContinuar.focus();
});

// Só preenche o campo: gastar cota é sempre decisão de quem está usando.
$('sorte').addEventListener('click', () => {
  const opcoes = IDEIAS.filter((ideia) => ideia !== campoBusca.value);
  campoBusca.value = opcoes[Math.floor(Math.random() * opcoes.length)];
  campoBusca.focus();
});

$('logo').addEventListener('click', (evento) => {
  evento.preventDefault();
  encerrarConversa();
  document.body.dataset.tela = 'inicio';
  document.title = 'Perguntaí';
  campoBusca.value = '';
  campoBusca.focus();
});

const config = await fetch('/api/config').then((r) => r.json());
$('aviso-demo').hidden = !config.demo;
campoBusca.maxLength = config.maxCaracteres;
campoContinuar.maxLength = config.maxCaracteres;
mostrarRestantes(config.restantes);
