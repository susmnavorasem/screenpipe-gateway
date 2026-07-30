import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizeChatCompletion } from '../src/normalizer.mjs'

test('normalizeChatCompletion joins OpenAI content blocks and preserves reasoning and tool calls', () => {
  const normalized = normalizeChatCompletion({
    id: 'upstream-id',
    choices: [{
      index: 0,
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'gateway-' },
          { type: 'output_text', text: 'ok' },
        ],
        reasoning_content: [{ type: 'text', text: 'brief reasoning' }],
        tool_calls: [{
          id: 'call_1',
          type: 'function',
          function: { name: 'lookup', arguments: '{"value":1}' },
        }],
      },
      finish_reason: 'tool_calls',
    }],
  }, 'gpt-5.6-terra')

  assert.equal(normalized.object, 'chat.completion')
  assert.equal(normalized.model, 'gpt-5.6-terra')
  assert.equal(normalized.choices[0].message.content, 'gateway-ok')
  assert.equal(normalized.choices[0].message.reasoning_content, 'brief reasoning')
  assert.deepEqual(normalized.choices[0].message.tool_calls, [{
    id: 'call_1',
    type: 'function',
    function: { name: 'lookup', arguments: '{"value":1}' },
  }])
})

test('normalizeChatCompletion maps generic content blocks to non-empty assistant content', () => {
  const normalized = normalizeChatCompletion({
    output: [{
      type: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text: 'block-response' }],
    }],
  }, 'gpt-5.6-terra')

  assert.equal(normalized.choices[0].message.content, 'block-response')
  assert.equal(normalized.choices[0].finish_reason, 'stop')
})
