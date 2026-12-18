# Сыч на подписке OpenCode Go (DeepSeek Flash)

С версии 1.18.0 бот умеет работать через шлюз **OpenCode Go** с моделью `deepseek-v4.1-flash`.
Это отдельный OpenAI-совместимый маршрут основного API: чат, проверки источников и планирование
поиска идут через один ключ подписки Go. Google-ключи, Tavily и нативные функции остаются как были.

## Что нужно в консоли OpenCode

1. Войдите в [OpenCode Console](https://opencode.ai/console) и убедитесь, что у workspace активна
   подписка **Go** (или Go Plus / Go Teams).
2. Создайте ключ: меню аккаунта → **API keys** → **Create API key**. Ключ показывается один раз,
   выглядит как `oc_sk_...`. Для общего сервера можно выпустить ключ сервисного аккаунта.
3. Откройте **Settings › Privacy → Regions** и выберите **Global**. По умолчанию разрешены только
   Europe & US, а DeepSeek V4.1 Flash 1214 и V4 Pro требуют Global — без этого запросы к ним
   могут быть отклонены.

## Настройки в `.env`

```env
AI_PROVIDER=opencode-go
OPENCODE_GO_API_KEY=oc_sk_ваш_ключ
MAIN_MODEL=deepseek-v4.1-flash
LOGIC_MODEL=glm-5.3-flash
```

Что делает пресет `AI_PROVIDER=opencode-go`:

- адрес шлюза `https://opencode.ai/inference/go/openai/v1` подставляется сам;
- ключ берётся из `OPENCODE_GO_API_KEY` (запасной вариант — `AI_API_KEY`);
- по умолчанию основная и поисковая модели — `deepseek-v4.1-flash`, фоновая — `glm-5.3-flash`;
- клиент отправляет свой `User-Agent` (`sych-bot/<версия>`) и стабильный `x-opencode-session`.

Если `AI_BASE_URL` задан явно, он должен совпадать с адресом шлюза Go (или быть удалён):
`https://opencode.ai/inference/go/openai/v1`. Адрес шлюза Go включает режим автоматически, даже без
`AI_PROVIDER`.

### Модели

| Назначение | Переменная | По умолчанию | Альтернативы в Go |
|---|---|---|---|
| Ответы и поиск | `MAIN_MODEL`, `RESEARCH_MODEL` | `deepseek-v4.1-flash` | `deepseek-v4.1-flash-fast` (быстрее, дороже), `deepseek-v4-pro` |
| Фоновый анализ профиля, напоминания | `LOGIC_MODEL` | `glm-5.3-flash` | `hy4-flash`, `gpt-6-luna` |

Список моделей и цен Go: `curl -s https://opencode.ai/inference/go/openai/v1/models`.

`RESEARCH_MODEL`, если не задана, следует за `MAIN_MODEL`. На проверках модель получает строгий
JSON; `deepseek-v4.1-flash` и `glm-5.3-flash` поддерживают structured output.

### Сессия

Go просит стабильный ID сессии в заголовке `x-opencode-session` для маршрутизации и кэша.
Бот генерирует один ID на процесс (`ses_sych_...`). При необходимости его можно закрепить:

```env
OPENCODE_GO_SESSION_ID=ses_ваш_id
```

### Ограничения Go

У подписки общий месячный лимит на все модели и окна 5 часов (20% месячного лимита) и недели
(50%, сброс в понедельник 00:00 UTC). Запросы к разным моделям расходуют один и тот же запас.
Модели из раздела «Decision» и эмбеддинги в бота не подключены.

OpenCode Go предназначен для OpenCode и других агентов для программирования, трафик проверяется
на злоупотребления. Использование ключа в чат-боте — на ваше усмотрение: при необычной нагрузке
Go может ограничить ключ.

## Что остаётся из прежней настройки

- `SEARCH_PROVIDER=tavily` и `TAVILY_API_KEY` — внешний поиск не меняется.
- `GOOGLE_GEMINI_API_KEY` — если ключи есть, работают нативный Google-резерв, описания картинок,
  голосовые и YouTube. Без Google-ключей основной маршрут полностью идёт через Go.
- `VOICE_TRANSCRIPTION_PROVIDER` — по умолчанию `google`; `openrouter` с Go-ключом не работает,
  для отключения голосовых выберите `off`.
- `PERPLEXITY` через `SEARCH_PROVIDER=perplexity` не предназначен для Go — оставьте `tavily`.

## Проверка после обновления

1. Сохраните `.env` и папку `data`.
2. Обновите код, затем `npm ci --omit=dev` и перезапустите процесс бота.
3. В логе запуска найдите строку:
   `[CONFIG] Провайдер opencode-go: https://opencode.ai/inference/go/openai/v1 | main=deepseek-v4.1-flash | logic=glm-5.3-flash`.
4. Напишите боту вопрос, требующий ответа («Сыч, как дела?»), и вопрос с интернет-поиском.
5. В логе ответов API ошибок `[API SMART FAIL]` быть не должно.

Если ответы уходят в Google-резерв или в ошибку, проверьте, что в `.env` именно этой установки
задан `OPENCODE_GO_API_KEY`, а `AI_BASE_URL` не указывает на OpenRouter. Переменные окружения
процесса (PM2/systemd) имеют приоритет над `.env`.
