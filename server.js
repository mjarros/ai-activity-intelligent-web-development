import path from 'node:path';
import { criarApp } from './src/app.js';
import { criarProvedorCopilot } from './src/copilot.js';
import { criarProvedorDemo } from './src/demo.js';

const demo = process.argv.includes('--demo');
const porta = Number(process.env.PORT) || 3000;
const limitePerguntas = Number(process.env.LIMITE_PERGUNTAS) || 30;
const token = process.env.COPILOT_GITHUB_TOKEN?.trim();

if (!demo && !token) {
  console.error(
    'COPILOT_GITHUB_TOKEN não foi definido.\n' +
      'Copie .env.example para .env e preencha o token, ou rode "npm run demo" para testar sem conta.',
  );
  process.exit(1);
}
if (!demo && token.startsWith('ghp_')) {
  console.error(
    'O Copilot não aceita tokens clássicos (ghp_). Crie um token fine-grained (github_pat_) ' +
      'com a permissão "Copilot Requests".',
  );
  process.exit(1);
}

const provedor = demo
  ? criarProvedorDemo()
  : criarProvedorCopilot({
      token,
      modelo: process.env.COPILOT_MODEL?.trim() || 'auto',
      diretorioDados: path.join(import.meta.dirname, '.copilot-data'),
    });

const app = criarApp({ provedor, limitePerguntas, demo });

// Escuta só em 127.0.0.1: ninguém na rede consegue gastar a cota do token.
const servidor = app.listen(porta, '127.0.0.1', (erro) => {
  if (erro) {
    console.error(`Não foi possível abrir a porta ${porta}: ${erro.message}`);
    process.exit(1);
  }
  console.log(`Perguntaí em http://localhost:${porta}${demo ? ' (modo demonstração)' : ''}`);
});

let encerrando = false;
async function encerrar() {
  if (encerrando) return;
  encerrando = true;
  servidor.close();
  servidor.closeAllConnections();
  await provedor.encerrar().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);
