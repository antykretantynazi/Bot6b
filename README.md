# Bot6b

Panel Hono + Mineflayer do sterowania botami Minecraft przez przeglądarkę.

## Wymagania

- Node.js 20 lub nowszy
- Dostęp do serwera Minecraft
- Hasła kont botów

## Instalacja

```bash
npm install
cp .env.example .env
cp policy.example.json policy.json
cp kitbot.example.json kitbot.json
```

Uzupełnij `.env` i skonfiguruj `policy.json` oraz `kitbot.json`. Nie commituj `.env`, haseł ani prawdziwej bazy SQLite.

```bash
npm start
```

Domyślnie panel działa na `127.0.0.1:3000`. Eksponuj go tylko przez HTTPS reverse proxy i ustaw `PUBLIC_ORIGIN`, np. `https://bot.example.org`.

## Sprawdzenie projektu

```bash
npm run check
npm test
```

## Bezpieczeństwo

- Panel powinien być dostępny tylko lokalnie lub przez uwierzytelnioną usługę.
- `PANEL_PASSWORD` można zastąpić hasłem zapisanym jako `salt:hash`, generowanym przez `crypto.scryptSync`.
- Politykę akcji i konfigurację kitbota najlepiej trzymać poza dostępem użytkownika panelu.
- Dostawy kitów wymagają odpowiedniej konfiguracji serwera, koordynatów, ruchu i testów na środowisku nieprodukcyjnym.
