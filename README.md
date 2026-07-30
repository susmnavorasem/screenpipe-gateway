# screenpipe-gateway

Локальный прокси-шлюз, совместимый с OpenAI API, для моделей ScreenPipe Cloud.
Принимает стандартные запросы OpenAI (`/v1/chat/completions`, `/v1/models`), инжектирует токен авторизации и проксирует их в ScreenPipe Cloud. Поддерживает стриминг (SSE). Ноль внешних зависимостей — только Node.js >= 18.

## Быстрый старт

```bash
# 1. Клонировать
git clone https://github.com/susmnavorasem/screenpipe-gateway.git
cd screenpipe-gateway

# 2. Скопировать конфиг и вставить свой токен
cp config.example.json config.json
# Открыть config.json и заменить YOUR_SCREENPIPE_TOKEN_HERE на свой токен

# 3. Запустить
npm start
# или в dev-режиме с авто-перезапуском:
npm run dev
```

Шлюз запустится на `http://127.0.0.1:18080`.

## Как получить токен ScreenPipe

1. Открой ScreenPipe IDE в браузере
2. Открой DevTools (F12) → вкладка Network
3. Сделай любой запрос к модели в IDE
4. Найди запрос в Network → посмотри заголовок `Authorization`
5. Скопируй токен (без префикса "Bearer ") в `config.json` → `upstream.authToken`

## Подключение OpenCode

В конфиге OpenCode (`opencode.json`) добавь провайдер:

```json
{
  "provider": {
    "screenpipe": {
      "id": "screenpipe",
      "name": "ScreenPipe Gateway",
      "api": "openai",
      "url": "http://127.0.0.1:18080/v1",
      "key": "not-needed",
      "models": {
        "claude-opus-5": { "id": "claude-opus-5", "name": "Claude Opus 5" },
        "gpt-5.6-sol": { "id": "gpt-5.6-sol", "name": "GPT 5.6 Sol" }
      }
    }
  }
}
```

## Доступные модели

| Локальное имя | Upstream модель | Описание |
|---|---|---|
| `claude-opus-5` | `anthropic/claude-opus-4-6-thinking` | Claude Opus 5 |
| `fable-5` | `google/fable-5` | Fable 5 |
| `gpt-5.6-sol` | `openai/gpt-5.6-sol` | GPT 5.6 Sol |
| `gpt-5.6-terra` | `openai/gpt-5.6-terra` | GPT 5.6 Terra |
| `gpt-5.6-luna` | `openai/gpt-5.6-luna` | GPT 5.6 Luna |

Модели настраиваются в `config.json` → `models`.

## API

- `GET /health` — статус шлюза
- `GET /v1/models` — список доступных моделей
- `POST /v1/chat/completions` — чат (стриминг и обычный режим)

## Переменные окружения

| Переменная | Описание | По умолчанию |
|---|---|---|
| `SCREENPIPE_PORT` | Порт шлюза | `18080` |
| `SCREENPIPE_UPSTREAM` | URL upstream API | из конфига |
| `SCREENPIPE_TOKEN` | Токен авторизации | из конфига |

## Конфигурация

См. `config.example.json`. Ключевые поля:

- `port` — порт (18080)
- `upstream.baseUrl` — URL ScreenPipe Cloud API
- `upstream.authToken` — токен авторизации
- `upstream.authHeader` — имя заголовка (Authorization)
- `upstream.authPrefix` — префикс (Bearer)
- `models` — маппинг локальных имён на upstream модели
- `requestTransform` — режим трансформации запросов (`passthrough` — без изменений)
- `timeout` — таймаут запроса к upstream (мс)
- `logLevel` — уровень логирования (debug/info/warn/error)
