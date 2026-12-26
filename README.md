# Perguntaí

Exercício da disciplina de Intelligent Web Development - MBA Engenharia de Software Impacta.

Aplicativo web com cara de buscador que, em vez de listar páginas, conversa com você. Ele é um wrapper do GitHub Copilot: cada pergunta vai para o Copilot pelo [SDK oficial](https://docs.github.com/en/copilot/get-started/sdk-quickstart) (`@github/copilot-sdk`) e a resposta aparece na tela enquanto é gerada.

## Como rodar

É preciso ter Node.js 22.12 ou mais novo.

```bash
npm install
npm run demo
```

O modo demonstração abre em <http://localhost:3000> com respostas fixas. Serve para ver a interface sem conta e sem custo.

### Com o GitHub Copilot

1. Ative o Copilot na sua conta em <https://github.com/settings/copilot>. Segundo a [documentação](https://docs.github.com/en/copilot/get-started/plans), o plano gratuito inclui o Copilot CLI, que é a base do SDK, com uma cota mensal limitada e seleção automática de modelo.
2. Crie um [token fine-grained](https://github.com/settings/personal-access-tokens/new). Em **Resource owner**, escolha sua conta pessoal. Em **Permissions > Account**, adicione **Copilot Requests**. Tokens clássicos (`ghp_`) não funcionam.
3. Copie `.env.example` para `.env` e cole o token em `COPILOT_GITHUB_TOKEN`.
4. Rode `npm start`.

## Chave e consumo

- O token fica só no `.env`, que está no `.gitignore`. Ele é lido pelo servidor e nunca é enviado ao navegador.
- O servidor atende apenas a própria máquina (`127.0.0.1`). Não hospede o projeto com o seu token.
- Cada execução aceita 30 perguntas (`LIMITE_PERGUNTAS`), cada conversa aceita 10 e cada pergunta tem até 1000 caracteres.
- Parar a resposta, fechar a página ou começar outra busca cancela a geração.
- As ferramentas de agente do Copilot (terminal, arquivos, MCP) ficam desligadas, então ele só devolve texto.
- Ao fim de cada resposta aparecem o modelo usado e os tokens gastos.

Se um token vazar, revogue-o em <https://github.com/settings/personal-access-tokens>.

## Estrutura

| Caminho | Função |
| --- | --- |
| `server.js` | Lê a configuração e inicia o servidor |
| `src/app.js` | Rotas, limites e transmissão da resposta |
| `src/copilot.js` | Integração com o SDK do Copilot |
| `src/demo.js` | Respostas fixas do modo demonstração |
| `public/` | Interface em HTML, CSS e JavaScript |
| `test/` | Testes automatizados (`npm test`) |
