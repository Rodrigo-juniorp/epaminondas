# Epaminondas

**Um hub de IA para o seu desktop.** Converse com OpenRouter, OpenAI, Anthropic, Google Gemini, Groq e Ollama no mesmo lugar — troque de modelo no meio da conversa, compare respostas lado a lado e guarde suas chaves cifradas na máquina.

![Tela inicial do Epaminondas](docs/screenshot.png)

## Por que ele existe

Cada provedor tem seu site, sua chave, seu limite e seu formato de API. O Epaminondas junta tudo em uma janela só:

- **Seis provedores, uma interface.** OpenRouter (centenas de modelos com uma chave), OpenAI, Anthropic, Gemini, Groq e Ollama local.
- **Streaming de verdade.** A resposta aparece conforme é gerada, com botão de parar.
- **Catálogo de modelos ao vivo.** A lista vem da API de cada provedor (o OpenRouter lista ~470 modelos) e você ainda pode digitar qualquer ID manualmente.
- **Modo comparar.** Envie o mesmo pedido para três modelos e veja as respostas em colunas, com tempo e tokens de cada um.
- **Modo conselho.** Envia o mesmo pedido a várias IAs que conversam entre si (respostas → refinamento → síntese) e devolve a melhor resposta final.
- **Chaves protegidas.** Ficam cifradas pelo cofre do sistema (DPAPI no Windows, Keychain no macOS, libsecret no Linux). O renderer nunca vê a chave.
- **Histórico local.** Conversas com busca, renomear, excluir e agrupamento por data. Nada vai para servidor nenhum além do provedor que você escolher.
- **Detalhes que importam.** Markdown com realce de código e botão copiar, prompt de sistema por conversa, temperatura ajustável, regerar resposta, atalhos de teclado.

## Requisitos

- **Node.js 20+** (testado com Node 26)
- Windows 10/11, macOS 12+ ou Linux com ambiente gráfico
- Uma chave de pelo menos um provedor (exceto Ollama, que roda local)

## Instalação

```bash
git clone https://github.com/Rodrigo-juniorp/epaminondas.git
cd epaminondas
npm install
npm run dev
```

`npm run dev` sobe o Vite e abre o app com recarregamento automático.

Para rodar a versão de produção compilada:

```bash
npm start
```

Para gerar o instalador:

```bash
npm run dist:win     # Windows (NSIS)
npm run dist:linux   # AppImage
npm run dist         # plataforma atual
```

O instalador sai em `release/`.

### Instalando no Windows (para aparecer na busca da barra de tarefas)

Rodar com `npm run dev` **não** cria atalho, então o app não aparece na busca do Windows. Para isso é preciso instalar:

```powershell
npm run dist:win
.\release\"Epaminondas Setup 1.0.0.exe"
```

O instalador é por usuário (não pede administrador), cria atalho na área de trabalho e no menu Iniciar, e registra o app com o AppUserModelID `com.rodrigojunior.epaminondas`. Depois de instalar, pesquisar “Epaminondas” na barra de tarefas mostra o app com o ícone correto.

Se o ícone demorar a atualizar na busca, force a reconstrução do cache:

```powershell
ie4uinit.exe -show
```

Para trocar o ícone, gere os arquivos a partir de uma imagem quadrada (o script cria `build/icon.png` 512×512 e `build/icon.ico` com 16/24/32/48/64/128/256 px, com cantos arredondados):

```powershell
powershell -File scripts/make-icon.ps1 -Source C:\caminho\imagem.png
npm run dist:win
```

## Conectando os provedores

Abra **Configurações** (ícone de engrenagem ou `Ctrl+,`), cole a chave e clique em **Salvar**. O botão **Testar conexão** confirma que a chave funciona e lista os modelos disponíveis.

| Provedor | Onde pegar a chave | Observações |
| --- | --- | --- |
| OpenRouter | <https://openrouter.ai/settings/keys> | Uma chave, centenas de modelos. O catálogo é público e aparece mesmo sem chave. |
| OpenAI | <https://platform.openai.com/api-keys> | Modelos GPT, o-series etc. |
| Anthropic | <https://console.anthropic.com/settings/keys> | Família Claude. |
| Google Gemini | <https://aistudio.google.com/apikey> | API do Google AI Studio. |
| Groq | <https://console.groq.com/keys> | Modelos abertos com inferência muito rápida. |
| Ollama | <https://ollama.com/download> | Sem chave. Rode `ollama serve` e baixe um modelo com `ollama pull llama3.1`. |

Cada provedor aceita um **endereço de API alternativo** (em “Endereço da API”), útil para proxies, gateways compatíveis ou um Ollama em outra máquina.

## Atalhos

| Atalho | Ação |
| --- | --- |
| `Enter` | Envia a mensagem (configurável) |
| `Shift+Enter` | Quebra a linha |
| `Ctrl+N` | Nova conversa |
| `Ctrl+,` | Abrir configurações |
| `Esc` | Fechar menus e janelas |

## Modo agente (a IA controla o PC)

Ative o botão **Agente** na barra superior de uma conversa. No modo agente, a IA tem acesso a ferramentas para:

- Executar comandos no terminal (`run_command`)
- Ler, criar e editar arquivos (`read_file`, `write_file`, `list_directory`)
- Abrir aplicativos e URLs (`open_app`, `open_url`)
- Enviar teclas para a janela ativa (`send_keys`)
- Consultar informações do sistema (`get_system_info`)

Ações perigosas (comandos, escrita de arquivo, abrir apps, teclas) **sempre pedem confirmação** antes de executar — você vê exatamente o que será feito e aprova ou cancela. O histórico de chamadas aparece na própria mensagem, com saída e status.

> Dica: use um modelo com bom suporte a ferramentas (GPT-4.1, Claude, Llama 3.3, etc.). Modelos pequenos podem não chamar as ferramentas corretamente.

## Modo conselho (IAs que conversam entre si)

O **Conselho de IA** junta várias inteligências artificias para chegar a uma resposta melhor:

1. **Respostas** — cada IA do conselho responde o pedido por separado (em paralelo dentro do conselho).
2. **Refinamento** — cada IA recebe as respostas dos colegas e produz a sua versão final refinada.
3. **Síntese** — a IA do primeiro participante consolida tudo em uma resposta final.

Interface: **Conselho** no switch `Chat / Comparar / Conselho` do topo ou em **Conselho de IA** na barra lateral inferior.

Detalhes de implementação:

- O conselho reusa o motor `startChat` do Electron (streaming por provedor, abortável, usage/tokens).
- O primeiro participante da lista é o sintetizador da resposta final; os demais são avaliados e refinados.
- Até 4 participantes por conselho (1 a 4 IAs); cada um com provedor/modelo próprio (via `ModelPicker`).
- Ao parar, interrompe a rodada em curso; ao final, a síntese fica destacada.


## Extensão do Chrome

A pasta `extension/` contém uma extensão (Manifest V3) que traz o Epaminondas para o navegador:

- Painel lateral de chat em qualquer página
- Botão “Resumir esta página” e “Explicar seleção”
- Status de conexão com o app local

### Como instalar

1. Abra o Epaminondas no desktop (ele precisa estar rodando para a extensão funcionar — ela fala com `http://127.0.0.1:47821`).
2. No Chrome, abra `chrome://extensions` e ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e selecione a pasta `extension/` do projeto.
4. Clique no ícone do Epaminondas na barra do Chrome para abrir o painel.

A extensão usa as chaves já configuradas no app — não é preciso colar chave nenhuma no navegador.

## Como a segurança foi montada

- **Processo principal apenas.** Todas as chamadas HTTP saem do processo principal do Electron. O renderer não tem `fetch` liberado: o `Content-Security-Policy` bloqueia conexões (`connect-src 'none'`).
- **Chaves cifradas.** `safeStorage` usa o cofre do sistema operacional. O arquivo `epaminondas-config.json` fica na pasta de dados do app e guarda apenas o texto cifrado.
- **Renderer isolado.** `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` e uma API mínima exposta via `contextBridge`.
- **Links seguros.** Qualquer link abre no navegador do sistema; só `http` e `https` são aceitos.
- **Sem telemetria.** O app não envia nada para nós. O histórico fica no `localStorage` do próprio app.

Se o cofre do sistema não estiver disponível (alguns Linux sem keyring), o app avisa e usa ofuscação local — evite usar em máquina compartilhada nesse caso.

## Arquitetura

```
electron/
  main.js        janela, IPC, ciclo de vida
  preload.js     ponte segura (contextBridge)
  providers.js   streaming e catálogos das 6 APIs
  store.js       configuração e chaves cifradas
src/
  App.tsx        estado, streaming, conversas
  components/    Chat, Comparar, Configurações, ModelPicker…
  lib/           persistência local, hooks e utilidades
scripts/
  dev.mjs        Vite + Electron em modo desenvolvimento
  ui-check.js    teste de fumaça da interface (DOM)
  make-icon.ps1  gera icon.png + icon.ico a partir de uma imagem
```

Formatos de API suportados:

- **OpenAI-compatível** (`/chat/completions` com SSE): OpenAI, OpenRouter, Groq, Ollama
- **Anthropic** (`/v1/messages`, eventos `content_block_delta`)
- **Gemini** (`streamGenerateContent?alt=sse`)

## Testes

```bash
npm run typecheck    # TypeScript estrito
npm run build        # build de produção
```

Teste de fumaça da interface (roda com perfil isolado, sem tocar no seu histórico):

```powershell
$env:EPAMINONDAS_UI_CHECK="$PWD\scripts\ui-check.js"
.\node_modules\.bin\electron.cmd .
```

O app imprime um JSON com medições de layout e o resultado das interações.

## Problemas comuns

**O `npm install` para em “install scripts not yet covered by allowScripts”.**
O npm 11 bloqueia scripts de instalação por padrão. Libere só o necessário:

```bash
npm install-scripts approve electron
npm install-scripts approve esbuild
npm install-scripts approve electron-winstaller
```

Se o binário do Electron ainda não existir, rode `node node_modules/electron/install.js`.

**O Electron baixou, mas `node_modules/electron/dist` só tem a pasta `locales`.**
A extração do ZIP falhou (comum em caminhos com acentos no Windows). Extraia manualmente:

```powershell
$zip = Get-ChildItem "$env:LOCALAPPDATA\electron\Cache" -Recurse -Filter "electron-v*-win32-x64.zip" | Select-Object -First 1
tar -xf $zip.FullName -C .\node_modules\electron\dist
Set-Content -NoNewline .\node_modules\electron\path.txt "electron.exe"
```

**“Nada escutando em http://localhost:11434”.** O Ollama não está rodando. Abra o app do Ollama ou execute `ollama serve`.

**Erro 401 / 402 / 429.** 401 é chave inválida; 402 é falta de créditos no provedor; 429 é limite de requisições — espere alguns segundos ou troque de modelo.

**Aviso do Windows ao instalar.** O instalador não é assinado digitalmente; o SmartScreen pode pedir confirmação.

## Licença

MIT — veja [LICENSE](LICENSE).

Feito por [Rodrigo Junior](https://github.com/Rodrigo-juniorp).