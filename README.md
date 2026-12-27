# Personal Health Hub

Приватная PWA для одного владельца. Сейчас доступны локальные прототипы этапа 0. Основной API, хранение измерений и деплой пока не реализованы.

[ТЗ](docs/SPECIFICATION.md) · [Архитектура](docs/ARCHITECTURE.md) · [План](docs/ROADMAP.md) · [Прогресс](docs/PROGRESS.md) · [Протокол испытаний](docs/STAGE-0.md) · [Правила](AGENTS.md)

## Локальная проверка

Node.js 24.22.3 и npm 11.19.1. Запуск из корня репозитория, без БД и секретов.

```sh
./scripts/setup.sh
npm run lint
npm run typecheck
npm test
npm run build
npm run probe < tests/mail.json
npm run probe < tests/shortcut.json
```

Команда probe принимает один JSON из stdin. Пример письма даёт grabfood, delivered и одну позицию. Пример Shortcuts даёт valid и одно наблюдение. Код выхода 1 означает нераспознанный формат. После сборки доступен `node dist/packages/connectors/src/probe.js`. Проверять в Cloud только на синтетических данных.

## Развёртывание

Этап 5 предусматривает GitHub Actions, HTTPS, проверку ресурсов, резервирование и откат. Публикация текущего прототипа и подключение к VPS не предусмотрены.

## Приватные испытания этапа 0

- [Gmail OAuth, проверка 25 писем и повтор](docs/GMAIL.md)
- [Настройка iPhone и тестового HTTPS-приёмника](docs/IPHONE.md)
- [Матрица 46 проверяемых типов](docs/METRICS.md)

Для npm test нужен OpenSSL CLI с поддержкой -addext. Пробы используют встроенную SQLite Node 24 для отпечатков. Это отдельные локальные инструменты, без развёртывания production.
