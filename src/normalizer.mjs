function textFromValue(value) {
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object') return ''
  if (typeof value.text === 'string') return value.text
  if (typeof value.value === 'string') return value.value
  if (typeof value.content === 'string') return value.content
  return ''
}

export function textFromContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return textFromValue(content)
  return content.map((block) => {
    if (typeof block === 'string') return block
    if (!block || typeof block !== 'object') return ''
    if (['text', 'output_text', 'input_text', 'thinking', 'reasoning'].includes(block.type)) {
      return textFromValue(block)
    }
    return ''
  }).join('')
}

function normalizeMessage(message = {}) {
  const normalized = {
    role: typeof message.role === 'string' ? message.role : 'assistant',
    content: textFromContent(message.content),
  }
  const reasoning = textFromContent(
    message.reasoning_content ?? message.reasoning ?? message.thinking ?? message.reasoning_details,
  )
  if (reasoning) normalized.reasoning_content = reasoning
  if (Array.isArray(message.tool_calls)) normalized.tool_calls = message.tool_calls
  if (message.function_call) normalized.function_call = message.function_call
  if (message.refusal !== undefined) normalized.refusal = message.refusal
  return normalized
}

function responseChoices(response) {
  if (Array.isArray(response?.choices)) return response.choices
  if (!Array.isArray(response?.output)) return []
  return response.output
    .filter((item) => item?.type === 'message' || item?.role === 'assistant')
    .map((item, index) => ({
      index,
      message: item,
      finish_reason: item.status === 'incomplete' ? 'length' : 'stop',
    }))
}

export function normalizeChatCompletion(response, requestedModel) {
  const choices = responseChoices(response).map((choice, index) => ({
    index: Number.isInteger(choice?.index) ? choice.index : index,
    message: normalizeMessage(choice?.message ?? choice?.delta ?? choice),
    finish_reason: choice?.finish_reason ?? choice?.stop_reason ?? 'stop',
  }))
  return {
    id: typeof response?.id === 'string' ? response.id : `chatcmpl-sp-${Date.now().toString(36)}`,
    object: 'chat.completion',
    created: Number.isFinite(response?.created) ? response.created : Math.floor(Date.now() / 1000),
    model: requestedModel,
    choices,
    ...(response?.usage ? { usage: response.usage } : { usage: null }),
  }
}

export function normalizeChatCompletionChunk(event, requestedModel) {
  if (!event || typeof event !== 'object' || !Array.isArray(event.choices)) return event
  return {
    ...event,
    object: 'chat.completion.chunk',
    model: requestedModel,
    choices: event.choices.map((choice, index) => {
      const delta = choice?.delta ?? {}
      const normalizedDelta = { ...delta }
      if (Array.isArray(delta.content)) normalizedDelta.content = textFromContent(delta.content)
      if (Array.isArray(delta.reasoning_content)) normalizedDelta.reasoning_content = textFromContent(delta.reasoning_content)
      if (Array.isArray(delta.reasoning)) normalizedDelta.reasoning_content = textFromContent(delta.reasoning)
      if (Array.isArray(delta.thinking)) normalizedDelta.reasoning_content = textFromContent(delta.thinking)
      return {
        ...choice,
        index: Number.isInteger(choice?.index) ? choice.index : index,
        delta: normalizedDelta,
      }
    }),
  }
}
