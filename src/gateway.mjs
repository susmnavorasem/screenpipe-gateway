// screenpipe-gateway — local OpenAI-compatible proxy for ScreenPipe Cloud models.
// Pure Node.js, zero external dependencies. Requires Node >= 18.

import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

// ——— Config ——————————————————————————————————————————————————————————

const configPath = process.argv[2]
if (!configPath) {
  console.error('Usage: node src/gateway.mjs <config.json>')
  console.error('  Copy config.example.json → config.json and fill in your token.')
  process.exit(1)
}

const resolvedPath = resolve(configPath)
if (!existsSync(resolvedPath)) {
  console.error(`Config not found: ${resolvedPath}`)
  process.exit(1)
}

const config = JSON.parse(readFileSync(resolvedPath, 'utf8'))

const PORT = Number(process.env.SCREENPIPE_PORT ?? config.port ?? 18080)

// [S8] — PORT NaN / out-of-range crash guard
if (!Number.isFinite(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`[FATAL] Invalid PORT value: ${process.env.SCREENPIPE_PORT ?? config.port}. Must be 1-65535.`)
  process.exit(1)
}

const UPSTREAM_BASE = process.env.SCREENPIPE_UPSTREAM ?? config.upstream?.baseUrl ?? 'https://screenpi.pe/api'
const AUTH_TOKEN = process.env.SCREENPIPE_TOKEN ?? config.upstream?.authToken ?? ''
const AUTH_HEADER = config.upstream?.authHeader ?? 'Authorization'
const AUTH_PREFIX = config.upstream?.authPrefix ?? 'Bearer '
// [S7] — timeout: 0 causes instant abort → enforce positive value
const REQUEST_TIMEOUT = config.timeout > 0 ? config.timeout : 120_000
const LOG_LEVEL = config.logLevel ?? 'info'
const REQUEST_TRANSFORM = config.requestTransform ?? 'passthrough'
const MODELS = config.models ?? {}

// [S3] — body size limit constant (10 MB)
const MAX_BODY_SIZE = 10_485_760

if (!AUTH_TOKEN || AUTH_TOKEN === 'YOUR_SCREENPIPE_TOKEN_HERE') {
  console.error('[FATAL] No auth token configured. Set upstream.authToken in config.json or SCREENPIPE_TOKEN env var.')
  process.exit(1)
}

// ——— Logging —————————————————————————————————————————————————————————

const LOG_LEVELS = { debug: 0, info: 1, warn: 2, error: 3 }
const currentLogLevel = LOG_LEVELS[LOG_LEVEL] ?? 1

function log(level, msg, extra) {
  if ((LOG_LEVELS[level] ?? 1) < currentLogLevel) return
  const ts = new Date().toISOString()
  const tag = level.toUpperCase().padEnd(5)
  const suffix = extra ? ' ' + JSON.stringify(extra) : ''
  console.log(`[${ts}] ${tag} ${msg}${suffix}`)
}

// ——— Helpers —————————————————————————————————————————————————————————

// [S3] — readBody with MAX_BODY_SIZE enforcement
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let totalSize = 0
    req.on('data', (chunk) => {
      totalSize += chunk.byteLength
      if (totalSize > MAX_BODY_SIZE) {
        req.destroy()
        reject({ status: 413, message: `Request body exceeds maximum size of ${MAX_BODY_SIZE} bytes` })
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

function sendError(res, status, message, type = 'error') {
  sendJson(res, status, {
    error: {
      message,
      type,
      code: status,
    },
  })
}

function generateId() {
  return 'chatcmpl-sp-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

// ——— Model resolution ————————————————————————————————————————————————

function resolveUpstreamModel(requestedModel) {
  const entry = MODELS[requestedModel]
  if (entry && entry.upstream) return entry.upstream
  return requestedModel
}

function getModelList() {
  const entries = Object.entries(MODELS)
  if (entries.length === 0) {
    return {
      object: 'list',
      data: [{
        id: 'default',
        object: 'model',
        created: 0,
        owned_by: 'screenpipe-gateway',
      }],
    }
  }
  return {
    object: 'list',
    data: entries.map(([id, info]) => ({
      id,
      object: 'model',
      created: 0,
      owned_by: 'screenpipe-gateway',
      ...(info.displayName ? { name: info.displayName } : {}),
    })),
  }
}

function isKnownModel(model) {
  if (Object.keys(MODELS).length === 0) return true
  return model in MODELS
}

// ——— Request transform ———————————————————————————————————————————————

function transformRequest(body, upstreamModel) {
  if (REQUEST_TRANSFORM === 'passthrough') {
    const parsed = JSON.parse(body)
    parsed.model = upstreamModel
    return JSON.stringify(parsed)
  }
  // Future: add 'screenpipe-v1' or other transform modes here
  const parsed = JSON.parse(body)
  parsed.model = upstreamModel
  return JSON.stringify(parsed)
}

// ——— Upstream communication ——————————————————————————————————————————

function buildUpstreamHeaders(extraHeaders) {
  const headers = {
    'content-type': 'application/json',
    'user-agent': 'screenpipe-gateway/0.1.0',
    ...(extraHeaders || {}),
  }
  headers[AUTH_HEADER.toLowerCase()] = AUTH_PREFIX + AUTH_TOKEN
  return headers
}

async function forwardChatCompletion(req, res, bodyText) {
  let parsed
  try {
    parsed = JSON.parse(bodyText)
  } catch {
    sendError(res, 400, 'Invalid JSON body')
    return
  }

  const requestedModel = parsed.model || 'default'
  if (!isKnownModel(requestedModel)) {
    sendError(res, 400, `Unknown model: ${requestedModel}. Use GET /v1/models to see available models.`)
    return
  }

  const upstreamModel = resolveUpstreamModel(requestedModel)
  const isStream = Boolean(parsed.stream)

  let upstreamBody
  try {
    upstreamBody = transformRequest(bodyText, upstreamModel)
  } catch (e) {
    sendError(res, 400, `Request transform failed: ${e.message}`)
    return
  }

  const upstreamUrl = UPSTREAM_BASE.replace(/\/$/, '') + '/v1/chat/completions'
  const headers = buildUpstreamHeaders()

  log('info', '→ upstream', {
    model: requestedModel,
    upstreamModel,
    stream: isStream,
    url: upstreamUrl,
  })

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT)

  let upstreamResponse
  try {
    upstreamResponse = await fetch(upstreamUrl, {
      method: 'POST',
      headers,
      body: upstreamBody,
      signal: controller.signal,
    })
  } catch (error) {
    clearTimeout(timeoutId)
    if (error.name === 'AbortError') {
      log('error', `← upstream TIMEOUT after ${REQUEST_TIMEOUT}ms`, { model: requestedModel })
      sendError(res, 504, `Upstream request timed out after ${REQUEST_TIMEOUT}ms`)
    } else {
      log('error', '← upstream NETWORK ERROR', { model: requestedModel, error: error.message })
      sendError(res, 502, `Upstream connection failed: ${error.message}`)
    }
    return
  }
  clearTimeout(timeoutId)

  const upstreamStatus = upstreamResponse.status
  const upstreamContentType = upstreamResponse.headers.get('content-type') || ''

  log('info', `← upstream ${upstreamStatus}`, {
    contentType: upstreamContentType,
    model: requestedModel,
  })

  // ——— Error responses ———————————————————————————————————————————————
  if (upstreamStatus >= 400) {
    let errorBody
    try {
      errorBody = await upstreamResponse.text()
    } catch {
      errorBody = `Upstream error ${upstreamStatus}`
    }
    log('warn', '← upstream error', { status: upstreamStatus, body: errorBody.slice(0, 500) })

    const mappedStatus = mapUpstreamStatus(upstreamStatus)
    try {
      const parsed = JSON.parse(errorBody)
      sendJson(res, mappedStatus, parsed)
    } catch {
      sendError(res, mappedStatus, errorBody.slice(0, 1000))
    }
    return
  }

  // ——— Streaming response ————————————————————————————————————————————
  if (isStream && upstreamContentType.includes('text/event-stream')) {
    await handleStreamPassthrough(req, res, upstreamResponse, requestedModel)
    return
  }

  if (isStream && !upstreamContentType.includes('text/event-stream')) {
    // Upstream returned non-streaming response for a streaming request.
    // Wrap it as a single SSE chunk + [DONE].
    await handleNonStreamToStream(res, upstreamResponse, requestedModel)
    return
  }

  // ——— Non-streaming response ————————————————————————————————————————
  await handleNonStreamResponse(res, upstreamResponse, requestedModel)
}

// [S6] — 403 kept as 403, only 401 maps to 401
function mapUpstreamStatus(status) {
  if (status === 401) return 401
  if (status === 429) return 429
  if (status >= 500) return 502
  return status
}

// ——— Stream passthrough ——————————————————————————————————————————————
// Default mode: upstream already sends OpenAI-compatible SSE — pipe through.

async function handleStreamPassthrough(req, res, upstreamResponse, requestedModel) {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    'connection': 'keep-alive',
    'x-screenpipe-model': requestedModel,
  })

  const reader = upstreamResponse.body?.getReader()
  if (!reader) {
    log('error', 'Upstream returned no body for streaming', { model: requestedModel })
    const errPayload = JSON.stringify({ error: { message: 'No upstream body', type: 'upstream_error' } })
    res.write(`data: ${errPayload}\n\n`)
    res.write('data: [DONE]\n\n')
    res.end()
    return
  }

  const decoder = new TextDecoder()
  let totalBytes = 0

  req.on('close', () => {
    reader.cancel().catch(() => {})
  })

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      const chunk = decoder.decode(value, { stream: true })
      totalBytes += value.byteLength
      res.write(chunk)
    }
  } catch (error) {
    // [S1] — SSE injection fix: use JSON.stringify instead of template literal
    log('error', 'Stream read error', { model: requestedModel, error: error.message })
    const errPayload = JSON.stringify({ error: { message: `Stream interrupted: ${error.message}`, type: 'stream_error' } })
    res.write(`data: ${errPayload}\n\n`)
  }

  log('info', 'stream complete', { model: requestedModel, bytes: totalBytes })
  res.end()
}

// ——— Non-stream to stream wrapper ————————————————————————————————————
// Upstream gave a JSON response, but the client asked for stream.
// Emit the content as a single SSE chunk sequence.

async function handleNonStreamToStream(res, upstreamResponse, requestedModel) {
  let body
  try {
    body = await upstreamResponse.text()
  } catch (e) {
    sendError(res, 502, `Failed to read upstream body: ${e.message}`)
    return
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    'connection': 'keep-alive',
    'x-screenpipe-model': requestedModel,
  })

  const id = generateId()
  const created = Math.floor(Date.now() / 1000)

  // Try to extract content from the upstream JSON response
  let content = ''
  try {
    const parsed = JSON.parse(body)
    content = parsed?.choices?.[0]?.message?.content
      ?? parsed?.choices?.[0]?.delta?.content
      ?? parsed?.content
      ?? parsed?.text
      ?? (typeof parsed === 'string' ? parsed : JSON.stringify(parsed))
  } catch {
    content = body
  }

  // [S5] — Emit role chunk with finish_reason: null
  writeSse(res, {
    id,
    object: 'chat.completion.chunk',
    created,
    model: requestedModel,
    choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }],
  })

  // [S5] — Emit content chunk with finish_reason: null
  writeSse(res, {
    id,
    object: 'chat.completion.chunk',
    created,
    model: requestedModel,
    choices: [{ index: 0, delta: { content }, finish_reason: null }],
  })

  // [S5] — Emit finish chunk with finish_reason: 'stop'
  writeSse(res, {
    id,
    object: 'chat.completion.chunk',
    created,
    model: requestedModel,
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
  })

  res.write('data: [DONE]\n\n')
  res.end()
}

// ——— Non-streaming response ——————————————————————————————————————————

async function handleNonStreamResponse(res, upstreamResponse, requestedModel) {
  let body
  try {
    body = await upstreamResponse.text()
  } catch (e) {
    sendError(res, 502, `Failed to read upstream body: ${e.message}`)
    return
  }

  // Try to parse and ensure OpenAI format
  try {
    const parsed = JSON.parse(body)

    // If it already looks like an OpenAI response, pass through with model override
    if (parsed.object === 'chat.completion' && Array.isArray(parsed.choices)) {
      parsed.model = requestedModel
      sendJson(res, 200, parsed)
      return
    }

    // Otherwise wrap in OpenAI format
    const content = parsed?.content
      ?? parsed?.text
      ?? parsed?.choices?.[0]?.message?.content
      ?? (typeof parsed === 'string' ? parsed : JSON.stringify(parsed))

    sendJson(res, 200, {
      id: generateId(),
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: requestedModel,
      choices: [{
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop',
      }],
      usage: null,
    })
  } catch {
    // Raw text response — wrap it
    sendJson(res, 200, {
      id: generateId(),
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: requestedModel,
      choices: [{
        index: 0,
        message: { role: 'assistant', content: body },
        finish_reason: 'stop',
      }],
      usage: null,
    })
  }
}

function writeSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`)
}

// ——— Health endpoint —————————————————————————————————————————————————

// [S4] — upstream URL only included when logLevel === 'debug'
function handleHealth(res) {
  const health = {
    status: 'ok',
    gateway: 'screenpipe-gateway',
    version: '0.1.0',
    models: Object.keys(MODELS).length,
    uptime: Math.floor(process.uptime()),
  }
  if (LOG_LEVEL === 'debug') {
    health.upstream = UPSTREAM_BASE
  }
  sendJson(res, 200, health)
}

// ——— Server ——————————————————————————————————————————————————————————

const server = createServer(async (req, res) => {
  const url = req.url?.split('?')[0] || '/'

  // [S2] — CORS * removed: no OPTIONS preflight, no wildcard origin header

  try {
    // Health check
    if (url === '/health' || url === '/') {
      handleHealth(res)
      return
    }

    // GET /v1/models
    if (req.method === 'GET' && url === '/v1/models') {
      sendJson(res, 200, getModelList())
      return
    }

    // POST /v1/chat/completions
    if (req.method === 'POST' && url === '/v1/chat/completions') {
      let bodyText
      try {
        bodyText = await readBody(req)
      } catch (err) {
        // [S3] — body size limit rejection
        if (err && err.status === 413) {
          sendError(res, 413, err.message)
          return
        }
        throw err
      }
      await forwardChatCompletion(req, res, bodyText)
      return
    }

    // 404
    sendError(res, 404, `Route not found: ${req.method} ${url}`)
  } catch (error) {
    log('error', 'Unhandled error', { url, method: req.method, error: error.message, stack: error.stack })
    if (!res.headersSent) {
      sendError(res, 500, 'Internal gateway error')
    }
  }
})

// ——— Startup —————————————————————————————————————————————————————————

server.listen(PORT, '127.0.0.1', () => {
  log('info', 'screenpipe-gateway listening', {
    url: `http://127.0.0.1:${PORT}`,
    upstream: UPSTREAM_BASE,
    models: Object.keys(MODELS).length,
    transform: REQUEST_TRANSFORM,
  })
  log('info', `Available models: ${Object.keys(MODELS).join(', ') || '(passthrough — any model)'}`)
  log('info', `Health: http://127.0.0.1:${PORT}/health`)
  log('info', `Chat:   POST http://127.0.0.1:${PORT}/v1/chat/completions`)
  log('info', `Models: GET  http://127.0.0.1:${PORT}/v1/models`)
})

// ——— Graceful shutdown ———————————————————————————————————————————————

let isShuttingDown = false

function shutdown(signal) {
  if (isShuttingDown) return
  isShuttingDown = true
  log('info', `${signal} received, shutting down...`)
  server.close(() => {
    log('info', 'Server closed')
    process.exit(0)
  })
  setTimeout(() => {
    log('warn', 'Forced shutdown after 5s timeout')
    process.exit(1)
  }, 5000)
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
