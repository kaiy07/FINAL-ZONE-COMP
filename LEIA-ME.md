# Final Zone — servidor completo

Tudo que o jogo precisa para jogar com amigos: Contra Squad (1x1 até 4x4), squad, mata-mata, Battle Royale com código, chat, voz, amigos e guildas.
Não precisa instalar nada. É só subir os arquivos.

## 1. Colocar no GitHub

1. Extraia o ZIP. Vão aparecer 11 arquivos soltos.
2. Entre em github.com, toque em **+** e em **New repository**.
3. Dê um nome (exemplo: `final-zone`), marque **Public** e toque em **Create repository**.
4. Toque em **uploading an existing file**, escolha os 11 arquivos de uma vez e espere o envio acabar. O `jogo.bin` tem 18 MB e demora um pouco.
5. Toque em **Commit changes**.

Os arquivos precisam ficar soltos na página principal do repositório, sem pasta em volta.

## 2. Ligar no Render

1. Entre em render.com com a sua conta do GitHub.
2. Toque em **New** e em **Web Service**, e escolha o repositório.
3. Confira os campos:
   - **Language:** Node
   - **Region:** Virginia (a mais perto do Brasil)
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
   - **Compute:** Free
4. Toque em **Deploy** e espere aparecer **Live**.
5. Abra o link que ele mostra (exemplo: `https://final-zone.onrender.com`). Esse é o link do jogo.

## 3. Jogar com amigos

- **Contra Squad, mata-mata e Battle Royale:** SALA PERSONALIZADA → criar → mandar o código.
- **Squad:** escolha SQUAD, toque em JOGAR e mande o código da equipe.

## Por que deixar o repositório público

No plano grátis o Render dá 5 GB de internet por mês. Com o repositório público, o jogo (18 MB) é baixado direto do GitHub e o Render só cuida das partidas. Com o repositório privado também funciona, mas cada jogador novo gasta 18 MB dessa cota.
Cada aparelho baixa o jogo uma vez só. Depois ele abre do próprio aparelho.

Nunca coloque senhas ou chaves nos arquivos. Elas vão só no Render, em **Environment**.

## O que o plano grátis tem de ruim

- O servidor dorme depois de 15 minutos sem ninguém. A primeira pessoa espera cerca de 1 minuto.
- Quando ele dorme ou reinicia, salas abertas, amigos e guildas somem, a não ser que você faça o passo abaixo.

## Opcional: não perder amigos e guildas (grátis)

1. Crie uma conta em upstash.com e um banco **Redis**.
2. Copie `UPSTASH_REDIS_REST_URL` e `UPSTASH_REDIS_REST_TOKEN`.
3. No Render, abra **Environment**, crie as duas variáveis com esses nomes e salve.

## Opcional: login com o Google e progresso na nuvem

Faça primeiro o passo do Upstash. Depois:

1. Em console.cloud.google.com crie um projeto e configure a tela de consentimento.
2. Em **Credenciais**, crie um **ID do cliente OAuth** do tipo **Aplicativo da Web**.
3. Em **URIs de redirecionamento autorizados** coloque `https://SEU-LINK.onrender.com/auth/google/callback`.
4. No Render, em **Environment**, crie `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`.

## Atualizar o jogo

Envie o `jogo.bin` novo por cima do antigo no GitHub. O Render atualiza sozinho e cada aparelho baixa a versão nova na próxima vez que abrir.

## Mudar as regras

No começo de `cs.js` ficam rodadas, tempo de loja, dinheiro e gás. Se mudar os tempos do gás, a contagem na tela precisa ser mudada também no jogo. No começo de `squad.js` ficam o tempo de busca e os abates do mata-mata.

## Conferir se está tudo certo

Abra `https://SEU-LINK.onrender.com/saude`. Ele mostra as salas abertas, os jogadores e se o banco e o Google estão ligados.

Em `relatos` aparecem os erros que os celulares contaram: em que tela o jogo estava, o modelo do aparelho e a versão do navegador. Nenhum nome ou conversa é guardado. Essa página pode ser vista por qualquer pessoa que tenha o link.

## Arquivos

| Arquivo | O que faz |
|---|---|
| `server.js` | Liga tudo e entrega o jogo |
| `cs.js` | Contra Squad: salas, rodadas, loja, gás, dano |
| `squad.js` | Squad, mata-mata e Battle Royale |
| `contas.js` | Amigos, guildas, login e progresso |
| `ws.js` | Conexão em tempo real |
| `arenas.json` | Pontos de nascimento de cada cidade |
| `pagina.html` | Tela que baixa e abre o jogo |
| `jogo.bin` | O jogo compactado |
| `package.json`, `render.yaml` | Configuração do Node e do Render |
| `LEIA-ME.md` | Este guia |
