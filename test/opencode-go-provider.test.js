const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const OpenAI = require('openai');

const GO_BASE_URL = 'https://opencode.ai/inference/go/openai/v1';

function load(file, dependencies, globals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    module, Buffer, URL, AbortController, setTimeout, clearTimeout,
    console: { log() {}, warn() {}, error() {} },
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    ...globals,
  }, { filename: file });
  return module.exports;
}

function loadConfig(env = {}) {
  return load('config.js', {
    '../package.json': { version: 'test' }, dotenv: { config() {} },
  }, { process: { env: { TELEGRAM_BOT_TOKEN: '123:test-token', ...env } } });
}

function loadAi(env = {}, response) {
  const config = loadConfig({ OPENCODE_GO_API_KEY: 'synthetic-go-key', ...env });
  config.geminiKeys = [];
  const clients = [], calls = [];
  const prompts = load('core/prompts.js', { '../config': config });
  class FakeGoogle {
    getGenerativeModel() { return { generateContent: async () => { throw new Error('native must not be used'); } }; }
  }
  class FakeOpenAI {
    constructor(options) {
      clients.push(options);
      this.chat = { completions: { create: async (body, requestOptions) => {
        calls.push({ body, requestOptions });
        return response ?? { choices: [{ finish_reason: 'stop', message: { content: '{}' } }] };
      } } };
    }
  }
  const ai = load('services/ai.js', {
    './quick-data': { quickData: async () => '' }, '../utils/research-sources': require('../src/utils/research-sources'),
    '@google/generative-ai': { GoogleGenerativeAI: FakeGoogle, HarmCategory: {}, HarmBlockThreshold: {} },
    '../config': config, '../core/prompts': prompts, axios: {}, openai: FakeOpenAI, '@tavily/core': {},
    './storage': { initGoogleStats() {}, incrementGoogleStat() {}, incrementStat() {} },
    '../utils/rich': {}, './youtube': {}, './youtube-gemini': {}, '../utils/content-policy': {}, './research': {},
    '../utils/private-context': require('../src/utils/private-context'),
    '../utils/profile-evidence': require('../src/utils/profile-evidence'),
    '../utils/voice': require('../src/utils/voice'),
    '../utils/reminders': require('../src/utils/reminders'),
    '../utils/async': require('../src/utils/async'),
  });
  return { ai, clients, calls, config };
}

test('opencode-go preset selects the Go gateway, DeepSeek Flash and a cheap logic model', () => {
  const config = loadConfig({ AI_PROVIDER: 'opencode-go', OPENCODE_GO_API_KEY: 'synthetic-go-key' });
  assert.equal(config.opencodeGo, true);
  assert.equal(config.aiBaseUrl, GO_BASE_URL);
  assert.equal(config.aiKey, 'synthetic-go-key');
  assert.equal(config.mainModel, 'deepseek-v4.1-flash');
  assert.equal(config.researchModel, 'deepseek-v4.1-flash');
  assert.equal(config.logicModel, 'glm-5.3-flash');
  assert.match(config.opencodeGoSessionId, /^ses_sych_[a-z0-9]+$/);
});

test('opencode-go endpoint is detected from AI_BASE_URL alone', () => {
  for (const value of [GO_BASE_URL, `${GO_BASE_URL}/`]) {
    const config = loadConfig({ AI_BASE_URL: value, OPENCODE_GO_API_KEY: 'synthetic-go-key' });
    assert.equal(config.opencodeGo, true);
    assert.equal(config.mainModel, 'deepseek-v4.1-flash');
    assert.equal(config.aiKey, 'synthetic-go-key');
  }
});

test('explicit models and session ID override the opencode-go defaults', () => {
  const config = loadConfig({
    AI_PROVIDER: 'opencode-go', OPENCODE_GO_API_KEY: 'synthetic-go-key',
    MAIN_MODEL: 'deepseek-v4.1-flash-fast', RESEARCH_MODEL: 'deepseek-v4-pro',
    LOGIC_MODEL: 'hy4-flash', OPENCODE_GO_SESSION_ID: 'ses_custom',
  });
  assert.equal(config.mainModel, 'deepseek-v4.1-flash-fast');
  assert.equal(config.researchModel, 'deepseek-v4-pro');
  assert.equal(config.logicModel, 'hy4-flash');
  assert.equal(config.opencodeGoSessionId, 'ses_custom');
});

test('opencode-go rejects a foreign base URL and unknown providers without echoing values', () => {
  for (const value of ['https://openrouter.ai/api/v1', 'https://evil.test/inference/go/openai/v1',
    'http://opencode.ai/inference/go/openai/v1', 'https://opencode.ai/inference/openai/v1',
    'https://opencode.ai/inference/go/openai/v1?key=secret']) {
    assert.throws(() => loadConfig({ AI_PROVIDER: 'opencode-go', AI_BASE_URL: value, OPENCODE_GO_API_KEY: 'synthetic' }),
      error => error.message.includes('AI_BASE_URL') && !error.message.includes(value));
  }
  assert.throws(() => loadConfig({ AI_PROVIDER: 'typo-secret-provider' }),
    error => error.message.includes('AI_PROVIDER') && !error.message.includes('typo-secret-provider'));
});

test('existing OpenRouter defaults stay unchanged without the new variables', () => {
  const config = loadConfig({ OPENROUTER_API_KEY: 'synthetic-or-key' });
  assert.equal(config.opencodeGo, false);
  assert.equal(config.aiBaseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(config.mainModel, 'google/gemini-3.8-flash');
  assert.equal(config.logicModel, 'google/gemma-3-27b-it');
  assert.equal(config.aiKey, 'synthetic-or-key');
});

test('opencode-go client sends its identity headers and no OpenRouter-only parameters', async () => {
  const { ai, clients, calls, config } = loadAi({ AI_PROVIDER: 'opencode-go' });
  assert.equal(clients.length, 1);
  assert.equal(clients[0].baseURL, GO_BASE_URL);
  assert.equal(clients[0].defaultHeaders['x-opencode-session'], config.opencodeGoSessionId);
  assert.match(clients[0].defaultHeaders['User-Agent'], /^sych-bot\//);

  const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
  await ai.runBoundedLogicModel('{"a":1}', { timeoutMs: 1000, responseSchema: schema });
  const body = calls.at(-1).body;
  assert.equal(body.model, 'glm-5.3-flash');
  assert.equal(body.response_format.type, 'json_schema');
  assert.equal(body.provider, undefined, 'the OpenRouter provider routing hint is not sent to another gateway');
});

test('OpenRouter client keeps its old headers and provider routing hint', async () => {
  const { ai, clients, calls } = loadAi({ OPENROUTER_API_KEY: 'synthetic-or-key' });
  assert.equal(clients[0].baseURL, 'https://openrouter.ai/api/v1');
  assert.equal(clients[0].defaultHeaders['x-opencode-session'], undefined);
  assert.equal(clients[0].defaultHeaders['User-Agent'], undefined);
  const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false };
  await ai.runBoundedLogicModel('{"a":1}', { timeoutMs: 1000, responseSchema: schema });
  assert.equal(calls.at(-1).body.provider?.require_parameters, true);
});

test('the real OpenAI SDK delivers the custom User-Agent and session header', async () => {
  let received = null;
  const server = http.createServer((req, res) => {
    received = req.headers;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 1, model: 'm',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }] }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const client = new OpenAI({
      baseURL: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'synthetic',
      defaultHeaders: { 'User-Agent': 'sych-bot/test', 'x-opencode-session': 'ses_real_sdk_check' },
    });
    const result = await client.chat.completions.create({ model: 'deepseek-v4.1-flash', messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(result.choices[0].message.content, 'ok');
    assert.equal(received['user-agent'], 'sych-bot/test');
    assert.equal(received['x-opencode-session'], 'ses_real_sdk_check');
  } finally {
    server.close();
  }
});
