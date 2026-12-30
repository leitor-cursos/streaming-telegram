# Fichário

Player e organizador de videoaulas postadas em grupos do Telegram. Lista as pastas, os grupos e os vídeos da sua conta e toca cada vídeo na página, sem baixar o arquivo antes.

## Usar

    git clone https://github.com/RomuloLim/fichario.git
    cd fichario
    php -S localhost:8000 -t public

Abra http://localhost:8000. Na primeira vez, cole o `api_id` e o `api_hash` de https://my.telegram.org/apps e leia o QR code pelo Telegram do celular.

Para atualizar: `git pull` e recarregue a página. O `public/app.js` já vem gerado, então não precisa de `npm install` para usar.

## Mexer no código

    npm install
    npm run build

- `src/app.js`: login, pastas, grupos, vídeos e transmissão
- `public/sw.js`: entrega ao player só os trechos que ele pede
- A pasta aberta por padrão é a constante `INICIAL` em `src/app.js`

## Segurança

A chave e a sessão ficam só no navegador, nunca no repositório. A sessão dá acesso à sua conta do Telegram: use no seu computador e clique em "Sair da conta" para encerrá-la.
