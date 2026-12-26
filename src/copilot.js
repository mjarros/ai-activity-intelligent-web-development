import { CopilotClient } from '@github/copilot-sdk';
import { ErroDeUso } from './erros.js';

const TEMPO_MAXIMO_MS = 120_000;

// Instrução curta de propósito: ela é reenviada ao modelo em toda pergunta.
const INSTRUCOES = `Você é o Perguntaí, um buscador que responde em forma de conversa.
Responda no idioma da pergunta, em Markdown, começando pela resposta direta.
Seja breve: no máximo três parágrafos ou uma lista curta, salvo se pedirem detalhes.
Você não tem acesso à internet: não invente links nem fontes e avise quando a informação puder estar desatualizada.`;

const MENSAGENS = {
  authentication: 'O GitHub recusou o token. Confira se ele não expirou.',
  authorization: 'Este token não tem acesso ao Copilot. Confira a permissão "Copilot Requests".',
  policy: 'O uso do Copilot está bloqueado pelas configurações da conta ou da organização.',
  quota: 'A cota do Copilot desta conta acabou. Aguarde a renovação mensal.',
  rate_limit: 'O Copilot limitou o número de pedidos. Espere um pouco e tente de novo.',
  context_limit: 'A conversa ficou longa demais. Comece uma nova busca.',
};

export function criarProvedorCopilot({ token, modelo, diretorioDados, criarCliente }) {
  // O modo "empty" desliga tudo o que é próprio de um agente de código
  // (terminal, arquivos, MCP, instruções locais). Aqui só queremos texto.
  const cliente =
    criarCliente?.() ??
    new CopilotClient({
      mode: 'empty',
      gitHubToken: token,
      baseDirectory: diretorioDados,
      logLevel: 'error',
    });

  return {
    async abrirConversa() {
      let sessao;
      try {
        sessao = await cliente.createSession({
          model: modelo,
          streaming: true,
          availableTools: [],
          systemMessage: { mode: 'replace', content: INSTRUCOES },
        });
      } catch (erro) {
        console.error('Falha ao abrir sessão no Copilot:', erro.message);
        throw new ErroDeUso(
          /authenticat|token/i.test(erro.message)
            ? MENSAGENS.authentication
            : 'Não foi possível conectar ao Copilot. Veja o terminal do servidor.',
        );
      }

      let cancelada = false;

      return {
        async perguntar(texto, aoReceber) {
          cancelada = false;
          let recebido = '';
          let tipoDoErro;
          const uso = { entrada: 0, saida: 0, modelo: null };

          const parar = sessao.on((evento) => {
            if (evento.type === 'assistant.message_delta') {
              recebido += evento.data.deltaContent;
              aoReceber(evento.data.deltaContent);
            } else if (evento.type === 'assistant.usage') {
              uso.entrada += evento.data.inputTokens ?? 0;
              uso.saida += evento.data.outputTokens ?? 0;
              uso.modelo = evento.data.model ?? uso.modelo;
            } else if (evento.type === 'session.error') {
              tipoDoErro = evento.data.errorType;
            }
          });

          try {
            const final = await sessao.sendAndWait({ prompt: texto }, TEMPO_MAXIMO_MS);
            // Nem todo modelo transmite em partes; nesse caso o texto chega só no fim.
            if (!recebido && final?.data.content) aoReceber(final.data.content);
            return uso;
          } catch (erro) {
            if (cancelada) return uso;
            console.error('Falha na resposta do Copilot:', erro.message);
            // Garante que uma resposta que estourou o tempo pare de gastar tokens.
            await sessao.abort().catch(() => {});
            throw new ErroDeUso(
              MENSAGENS[tipoDoErro] ?? 'O Copilot não conseguiu responder. Tente de novo.',
            );
          } finally {
            parar();
          }
        },

        async cancelar() {
          cancelada = true;
          await sessao.abort();
        },

        async fechar() {
          await sessao.disconnect();
          await cliente.deleteSession(sessao.sessionId);
        },
      };
    },

    encerrar: () => cliente.stop(),
  };
}
