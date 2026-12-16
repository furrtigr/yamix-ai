# Yamix AI

Мультимодальный мини-агент веб-чат с упором на **свободу, интеллект, скорость и экономию ресурсов**, полностью на бесплатной инфраструктуре.

## Статус

- **Этап 0 (завершён):** чистый фундамент, репозиторий и Cloudflare Pages (`yamix-ai.pages.dev`).
- **Этап 1 (текущий — интерфейс готов, UI v1.4.3):** модульный zero-dependency mobile-first PWA без сборщика, тема «Графит» (переключатель тем убран из UI; CSS по-прежнему поддерживает `data-theme="oled"|"light"`), IndexedDB-история, компактный композер в стиле Claude (поле сверху, кнопки снизу; при фокусе не меняет размер; кнопка диктовки — тёмный круг #313131 со светло-серым контуром микрофона, белой становится только в режиме отправки), меню «+» открывается пружинной анимацией с каскадом пунктов и контурными иконками в стиле Claude (камера/фото/файлы), Enter — всегда перенос строки (отправка кнопкой или Ctrl/Cmd+Enter), сжатие фото (WebP), голосовая диктовка в поле ввода + TTS, XSS-безопасный Markdown, боковая панель с поиском/свайпом, локальный терминал. Кэш версионируется: SW precache через `cache:'reload'` + сетевой приоритет + boot-guard самолечения + авто-reload при новом деплое.

## Архитектура

| Слой | Решение | Зачем |
|---|---|---|
| **Edge + хостинг** | Cloudflare Pages + Pages Functions (`yamix-ai.pages.dev`) | Бесплатный статический трафик без лимитов, единый origin для `/api/*` |
| **Фронтенд** | Нативные ES-модули + `modulepreload` без бандлера | Мгновенный старт, ноль зависимостей, легко поддерживать даже с телефона |
| **Офлайн-слой** | Service Worker (`public/sw.js`) + IndexedDB | Мгновенный повторный запуск и приватная локальная история (0 ₽) |
| **Мультимедиа** | Клиентское сжатие фото (Canvas → WebP) + Лайтбокс | Экономия до ~80% трафика и токенов до отправки на сервер |
| **Голос** | Web Speech API (STT/TTS) + MediaRecorder | Обычная диктовка прямо в поле ввода, пауза/отмена/готово, озвучка ответов |
| **Серверная БД (этап 2+)** | Cloudflare D1 (SQLite) + KV | Синхронизация, лимиты, маршрутизация моделей |
| **Роутер моделей (этап 2)** | `/api/chat` (SSE) | Каскад: Workers AI → Gemini Free → Groq → OpenRouter `:free` |

## Безопасность

- Все ключи и токены хранятся **только** в зашифрованных переменных окружения Cloudflare (`wrangler secret`) / GitHub Secrets — никогда в репозитории.
- Строгий `CSP` (`script-src 'self'`, `worker-src 'self'`) в `public/_headers`.
- Встроенный парсер Markdown (`public/js/utils/markdown.js`) строит DOM-узлы напрямую без `innerHTML`, а `calc` в терминале работает на рекурсивном парсере без `eval`.

## Структура

```text
yamix-ai/
├── public/
│   ├── index.html             # Семантический каркас PWA и preloads
│   ├── styles.css             # Дизайн-система (Graphite по умолчанию; OLED/Light — data-theme)
│   ├── manifest.webmanifest   # Конфигурация PWA
│   ├── sw.js                  # Офлайн Service Worker (app shell)
│   ├── _headers               # CSP и правила кэширования
│   ├── assets/                # Логотипы (светлый и тёмный WebP)
│   ├── icons/                 # Иконки и favicons
│   └── js/
│       ├── app.js             # Тонкий оркестратор
│       ├── store.js           # Состояние + IndexedDB + экспорт/импорт
│       ├── voice.js           # STT-диктовка в поле ввода, TTS
│       ├── utils/
│       │   ├── dom.js         # DOM-хелперы, токенайзер, буфер, haptic
│       │   ├── markdown.js    # Zero-dep XSS-безопасный Markdown
│       │   └── media.js       # Клиентское сжатие WebP и чтение текстовых файлов
│       └── ui/
│           ├── composer.js    # Морфинг-композер, вложения, чипы инструментов, drag-and-drop
│           ├── thread.js      # Сообщения, trace/tool-блоки, демо-стрим UI
│           ├── search.js      # Безопасный поиск слов внутри текущего чата
│           ├── sidebar.js     # Шторка свайпом, поиск, группы дат, закрепление/переименование
│           ├── settings.js    # Нижняя шторка настроек, память, бэкап
│           ├── terminal.js    # Локальный терминал: calc, json, hash, b64, uuid, stats
│           └── lightbox.js    # Полноэкранный просмотр фото и текстовых файлов
├── .github/workflows/
│   └── deploy.yml             # CI-проверка + автодеплой на Cloudflare Pages
├── wrangler.jsonc
├── .gitignore
└── README.md
```

## Автодеплой (Cloudflare Pages)

Каждый пуш в `main` автоматически обновляет продакшн `https://yamix-ai.pages.dev`, а ветки (`arena/**`, `feat/**`) и PR получают отдельные preview-ссылки.

### Вариант 1 — GitHub Actions (уже добавлен `.github/workflows/deploy.yml`)
Работает даже если проект в Cloudflare создан через Direct Upload:
1. В GitHub откройте `Settings → Secrets and variables → Actions → New repository secret`.
2. Добавьте 2 секрета (никогда не храните их в коде):
   - `CLOUDFLARE_API_TOKEN` — токен с правом **Cloudflare Pages: Edit**;
   - `CLOUDFLARE_ACCOUNT_ID` — Account ID из панели Cloudflare.
3. После сохранения секретов любой пуш в `main`, `arena/**`, `feat/**` или ручной запуск `Run workflow` автоматически проверит JS/SW и задеплоит `./public` в проект `yamix-ai`.

### Вариант 2 — Нативная интеграция Cloudflare Pages ↔ GitHub (без секретов)
В Cloudflare Dashboard: *Workers & Pages → yamix-ai → Settings → Builds & deployments* подключите `furrtigr/yamix-ai`, укажите Production branch `main`, Build command оставьте пустым, Build output directory — `public`.

## Дорожная карта

1. **Этап 0:** Рабочая ссылка + репозиторий + архитектура.
2. **Этап 1 (текущий):** Премиальный mobile-first интерфейс (чат, голос, вложения, Markdown, история, темы, настройки, локальный терминал, Service Worker).
3. **Этап 2:** Edge-шлюз `/api/chat` (SSE-стриминг, Workers AI + авто-фолбэк на бесплатных провайдеров, защита владельца).
4. **Этап 3:** Серверная мультимодальность (Whisper STT для аудиоклипов, vision-анализ, парсинг PDF/документов).
5. **Этап 4:** Ядро мини-агента (tool calling, веб-поиск/fetch, Web Worker песочница, гибридная память).
6. **Этап 5:** Синхронизация (Cloudflare D1), кастомные пресеты агентов и тонкая оптимизация скорости/токенов.
