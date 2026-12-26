import { setTimeout as esperar } from 'node:timers/promises';

const INTERVALO_MS = 25;

/** Imita o Copilot com um texto fixo, para testar a interface sem conta nem custo. */
export function criarProvedorDemo({ intervalo = INTERVALO_MS } = {}) {
  return {
    async abrirConversa() {
      let numero = 0;
      let controle;
      return {
        async perguntar(texto, aoReceber) {
          numero += 1;
          controle = new AbortController();
          try {
            for (const parte of respostaDemo(texto, numero).split(/(?<=\s)/)) {
              await esperar(intervalo, null, { signal: controle.signal });
              aoReceber(parte);
            }
          } catch (erro) {
            if (erro.name !== 'AbortError') throw erro;
          }
          return { entrada: 0, saida: 0, modelo: 'demonstração' };
        },
        cancelar: async () => controle?.abort(),
        fechar: async () => controle?.abort(),
      };
    },
    encerrar: async () => {},
  };
}

function respostaDemo(texto, numero) {
  return `**Esta é uma resposta de demonstração.** Nenhuma chamada foi feita ao GitHub Copilot.

Você perguntou (mensagem ${numero} desta conversa):

> ${texto.replace(/\s+/g, ' ')}

Com um token configurado, o Copilot responderia aqui, com suporte a:

- texto em **Markdown**, exibido enquanto é gerado;
- trechos de código;
- perguntas de continuação na mesma conversa.

\`\`\`js
const resposta = await sessao.sendAndWait({ prompt: pergunta });
\`\`\`
`;
}
