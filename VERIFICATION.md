# Проверка ScreenPipe gateway

Дата: 2026-07-30. Секреты, содержимое токенов и персональные пути в результаты не записывались.

## Причина исходного пустого ответа

Локальная библиотека ScreenPipe Pi (`@earendil-works/pi-ai` 0.80.6) формирует streaming запросы с `stream: true`, `stream_options.include_usage: true`, `store: false`, `max_completion_tokens` и заголовками session affinity для моделей с такой compat-настройкой. Это подтверждено исходным файлом `.../pi-ai/dist/api/openai-completions.js` (функции `buildParams` и `createClient`).

Повторный безопасный запрос к реальному `POST https://api.screenpipe.com/v1/chat/completions` с `model=gpt-5.6-terra`, prompt `Reply with exactly: screenpipe-gateway-ok`, `stream=true` и `max_completion_tokens=32` вернул HTTP 200, 3 SSE event и `finish_reason=length`, но ни одного content delta. Такой же формат с `max_completion_tokens=512` вернул HTTP 200, 8 SSE event, `finish_reason=stop` и непустой текст `screenpipe-gateway-ok` (21 символ).

Следовательно, наблюдаемая причина была недостаточным completion budget: модель завершала generation до text output. Gateway теперь поднимает меньший `max_tokens`/`max_completion_tokens` до `minCompletionTokens` (по умолчанию 512), сохраняя более высокий запрос клиента.

## Проверки, выполненные после исправления

| Проверка | Результат |
|---|---|
| `npm test` | 2/2 passed: content blocks/reasoning/tool calls normalizer |
| `node --check src/gateway.mjs` и `node --check src/normalizer.mjs` | успешно |
| `git diff --check` | успешно |
| прямой upstream non-stream, `max_completion_tokens=512` | HTTP 200, `choices[0].message.content=direct-upstream-ok`, 18 символов |
| gateway non-stream c запросом `max_tokens=16` | HTTP 200, `choices[0].message.content=gateway-live-ok`, 15 символов; gateway повысил budget до 512 |
| gateway stream c запросом `max_tokens=16` | HTTP 200, `text/event-stream`, 5 JSON SSE event, собранный content `gateway-stream-ok`, 17 символов, `finish_reason=stop` |
| `GET /v1/models` | HTTP 200, ровно 5 ID: `gpt-5.6-sol`, `gpt-5.6-terra`, `claude-opus-5`, `claude-fable-5`, `claude-sonnet-5` |
| `opencode debug config` и `opencode models screenpipe-gateway` | провайдер распознан; показаны только те же пять моделей |

## Token reload

`getAuthToken()` вызывается в `buildUpstreamHeaders()` на каждый upstream request. При отсутствии `SCREENPIPE_TOKEN` и `upstream.authToken` он перечитывает `localSources.authFile` (default: `~/.screenpipe/pi-config/auth.json`). Изолированный mock-upstream test на localhost подтвердил reload без restart: с первым sandbox token gateway получил `401`; после замены содержимого sandbox auth-файла тот же process получил `200` и `reloaded-token-ok`. В рабочем локальном `config.json` явный upstream token отсутствует.

## Локальная OpenCode-конфигурация

В активный `~/.config/opencode/opencode.jsonc` добавлен только provider `screenpipe-gateway`:

- `npm`: `@ai-sdk/openai-compatible`;
- `options.baseURL`: `http://127.0.0.1:18080/v1`;
- `options.apiKey`: `screenpipe-gateway-local` (не ScreenPipe credential);
- модели и лимиты: пять ID из allowlist; GPT context/output `1050000/32000`, Claude `1000000/32000`; text/image input, text output.

Схема сверена с `https://opencode.ai/config.json`: provider поддерживает `npm`, `options.baseURL`, `options.apiKey`, `models`, `limit` и `modalities`.

## Runtime

Gateway запущен и слушает только `127.0.0.1:18080`; health endpoint сообщил `models=5`.

## Ограничение

`opencode run --model screenpipe-gateway/gpt-5.6-terra ...` в этой установленной OpenCode 1.15.13 завершился до запроса к провайдеру с `Error: Session not found`. Модельная конфигурация успешно распознана через `opencode models`; успешная реальная генерация доказана прямым upstream и gateway запросами выше.
