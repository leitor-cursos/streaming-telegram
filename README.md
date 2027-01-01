# Fichário

Site: https://leitor-cursos.github.io/streaming-telegram/

Player e organizador de videoaulas postadas em grupos do Telegram. Lista as pastas, os grupos e os vídeos da sua conta e toca cada vídeo na página, sem baixar o arquivo antes.

## Usar

    git clone https://github.com/leitor-cursos/streaming-telegram.git
    cd streaming-telegram
    php -S localhost:8000 -t public

Abra http://localhost:8000. Na primeira vez, cole o `api_id` e o `api_hash` de https://my.telegram.org/apps e entre lendo o QR code pelo Telegram de outro aparelho ou com seu número e o código que chega no Telegram. No celular, o site já abre no login por número.

Para atualizar: `git pull` e recarregue a página. O `public/app.js` já vem gerado, então não precisa de `npm install` para usar.

## O que dá para fazer

- **Continuar de onde parou:** a página inicial mostra a última aula, as próximas e o progresso de cada curso.
- **Marcar como feita:** clique no número da aula na lista ou no botão abaixo do vídeo. Ao chegar ao fim, a aula é marcada sozinha.
- **Anotar:** cada anotação pode ficar presa a um minuto do vídeo. Todas ficam reunidas em Anotações.
- **Repetir trecho:** marque onde começa e onde termina, e o vídeo repete só aquela parte. A velocidade vai de 50% a 200%, sem mudar o tom. Em "Anotar trecho" a repetição vira uma anotação, e clicar no tempo dela volta a repetir.
- **Arrumar os nomes das aulas:** na engrenagem do curso, use regex para mudar todos de uma vez ou edite um por um. No Telegram nada muda.
- **Afinar a guitarra:** em Afinação, no menu do alto, ficam as notas de cada corda e o passo a passo com afinador ou de ouvido.
- **Buscar:** procura aulas nos cursos já abertos, ou abre um link de vídeo do Telegram.

Atalhos na aula: espaço toca e pausa, setas pulam 5 segundos, J e L pulam 10, M tira o som, F abre em tela cheia e Ctrl+Enter salva a anotação.

O progresso e as anotações ficam guardados só neste navegador. Limpar os dados do site apaga tudo.

## Mexer no código

    npm install
    npm run build

- `src/app.js`: login, cursos, aulas, anotações e transmissão
- `public/sw.js`: entrega ao player só os trechos que ele pede
- A pasta aberta por padrão é a constante `INICIAL` em `src/app.js`

## Segurança

A chave e a sessão ficam só no navegador, nunca no repositório. A sessão dá acesso à sua conta do Telegram: use no seu computador e clique em "Sair da conta" para encerrá-la.

- **Apagar todos os dados**, no menu, encerra a sessão e apaga deste navegador a chave, o progresso, as anotações e os nomes mudados.
- A página não abre dentro de outro site e só se conecta ao próprio endereço e ao Telegram.
- Ao publicar, use um endereço só do Fichário. Sites no mesmo endereço, como dois projetos em `usuario.github.io`, conseguem ler os dados um do outro.
