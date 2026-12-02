# NoiseAnime

## Запуск
1. `npm install`
2. `npm start` — сервер сам найдёт рабочий токен Kodik (список из проекта AnimeParsers) и заменит его, если он умрёт.
   Свой токен можно задать так: `KODIK_TOKEN=... npm start` (PowerShell: `$env:KODIK_TOKEN="..."; npm start`)
3. Открой http://localhost:3000

## Render
- Build Command: `npm install`
- Start Command: `npm start`
- Environment → `KODIK_TOKEN` по желанию (без него токен ищется автоматически)

Токен нельзя класть в index.html — он должен быть только на сервере.

## Поиск (SEO)
Сайт отдаёт каждой странице аниме свой адрес `/anime/<id>` со своим title, description, Open Graph и JSON-LD, а также `/sitemap.xml` и `/robots.txt`.

Переменные окружения (на Render → Environment):
- `SITE_URL` — адрес сайта без слэша на конце, например `https://animehub.onrender.com` (или твой домен)
- `GOOGLE_VERIFICATION` — код из Google Search Console (meta-тег)
- `YANDEX_VERIFICATION` — код из Яндекс Вебмастера (meta-тег)

Дальше: добавь сайт в Google Search Console и Яндекс Вебмастер, подтверди владение (meta-тегом), отправь `https://твой-сайт/sitemap.xml`.
