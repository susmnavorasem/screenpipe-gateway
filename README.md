# screenpipe-gateway

Локальный прокси-шлюз, совместимый с OpenAI API, для моделей ScreenPipe Cloud.
Принимает стандартные запросы OpenAI (`/v1/chat/completions`, `/v1/models`), инжектирует токен авторизации и проксирует их в ScreenPipe Cloud. Поддерживает стриминг (SSE). Ноль внешних зависимостей — только Node.js >= 18.

## Быстрый старт

```bash
# 1. Клонировать
git clone https://github.com/susmnavorasem/screenpipe-gateway.git
cd screenpipe-gateway

# 2. Скопировать конфиг
cp config.example.json config.json
# По умолчанию шлюз читает token из ~/.screenpipe/pi-config/auth.json
# и модели из ~/.screenpipe/pi-config/models.json.

# 3. Запустить
npm start
# или в dev-режиме с авто-перезапуском:
npm run dev
```

Шлюз запустится на `http://127.0.0.1:18080`.

## Токен ScreenPipe

По умолчанию gateway читает `~/.screenpipe/pi-config/auth.json` перед **каждым** запросом к upstream. После входа в ScreenPipe новый токен начинает использоваться без перезапуска gateway. Не копируйте токен в `config.json`.

Для нестандартного окружения `SCREENPIPE_TOKEN` или `upstream.authToken` являются явным override; они имеют приоритет над auth-файлом.

## Подключение OpenCode

В конфиге OpenCode (`opencode.json`) добавь провайдер:

```json
{
  "provider": {
    "screenpipe-gateway": {
      "name": "ScreenPipe Gateway",
      "npm": "@ai-sdk/openai-compatible",
      "options": {
        "baseURL": "http://127.0.0.1:18080/v1",
        "apiKey": "screenpipe-gateway-local"
      },
      "models": {
        "gpt-5.6-sol": { "id": "gpt-5.6-sol", "name": "ScreenPipe GPT-5.6 Sol" },
        "gpt-5.6-terra": { "id": "gpt-5.6-terra", "name": "ScreenPipe GPT-5.6 Terra" },
        "claude-opus-5": { "id": "claude-opus-5", "name": "ScreenPipe Claude Opus 5" },
        "claude-fable-5": { "id": "claude-fable-5", "name": "ScreenPipe Claude Fable 5" },
        "claude-sonnet-5": { "id": "claude-sonnet-5", "name": "ScreenPipe Claude Sonnet 5" }
      }
    }
  }
}
```

## Доступные модели

Gateway читает метаданные из `~/.screenpipe/pi-config/models.json`, но публикует и принимает только фиксированный allowlist ниже. Записи `models` в `config.json` задают upstream ID/имя для этих пяти моделей и не могут раскрыть дополнительные модели.

| Локальное имя | Upstream модель | Описание |
|---|---|---|
| `gpt-5.6-sol` | `gpt-5.6-sol` | GPT-5.6 Sol |
| `gpt-5.6-terra` | `gpt-5.6-terra` | GPT-5.6 Terra |
| `claude-opus-5` | `claude-opus-5` | Claude Opus 5 |
| `claude-fable-5` | `claude-fable-5` | Claude Fable 5 |
| `claude-sonnet-5` | `claude-sonnet-5` | Claude Sonnet 5 |

Другие model IDs возвращают HTTP 400 и не появляются в `GET /v1/models`.

## API

- `GET /health` — статус шлюза
- `GET /v1/models` — список доступных моделей
- `POST /v1/chat/completions` — чат (стриминг и обычный режим)

## Переменные окружения

| Переменная | Описание | По умолчанию |
|---|---|---|
| `SCREENPIPE_PORT` | Порт шлюза | `18080` |
| `SCREENPIPE_UPSTREAM` | URL upstream API | из конфига |
| `SCREENPIPE_TOKEN` | Явный токен авторизации | из конфига/auth-файла |
| `SCREENPIPE_MODELS_FILE` | Путь к JSON с моделями ScreenPipe | `~/.screenpipe/pi-config/models.json` |
| `SCREENPIPE_AUTH_FILE` | Путь к JSON с токеном ScreenPipe | `~/.screenpipe/pi-config/auth.json` |

## Конфигурация

См. `config.example.json`. Ключевые поля:

- `port` — порт (18080)
- `upstream.baseUrl` — URL ScreenPipe Cloud API
- `upstream.authToken` — необязательный явный токен авторизации; перекрывает auth-файл
- `upstream.authHeader` — имя заголовка (Authorization)
- `upstream.authPrefix` — префикс (Bearer)
- `localSources.modelsFile` — путь к файлу моделей; из него читаются metadata/маппинги для фиксированного allowlist
- `localSources.authFile` — путь к auth-файлу с полем `screenpipe`; перечитывается перед каждым upstream-запросом, если нет явного токена
- `models` — ручные маппинги/переопределения только для пяти allowlist ID
- `minCompletionTokens` — нижняя граница completion budget (по умолчанию `512`). ScreenPipe может потратить слишком маленький budget на reasoning и закончить ответом `finish_reason=length` без text content; gateway поднимает меньший `max_tokens`/`max_completion_tokens` до этой границы.

Поля `localSources` необязательны: без них используются `~/.screenpipe/pi-config/models.json` и `~/.screenpipe/pi-config/auth.json`. Приоритет токена: `SCREENPIPE_TOKEN`, затем `upstream.authToken`, затем `localSources.authFile` (или default auth-файл).
- `requestTransform` — режим трансформации запросов (`passthrough` — без изменений)
- `timeout` — таймаут запроса к upstream (мс)
- `logLevel` — уровень логирования (debug/info/warn/error)
