# Personal Health Hub

Приватная PWA для одного владельца. Владелец использует браузер или PWA на iPhone. На компьютер ничего устанавливать не нужно. Сервер пока не развёрнут.

[ТЗ](docs/SPECIFICATION.md) · [Архитектура](docs/ARCHITECTURE.md) · [План](docs/ROADMAP.md) · [Прогресс](docs/PROGRESS.md) · [Протокол испытаний](docs/STAGE-0.md) · [Правила](AGENTS.md)

## Локальная проверка для разработчика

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

## Сценарии владельца после выпуска

- [Gmail OAuth, проверка чеков и повтор](docs/GMAIL.md)
- [Настройка iPhone и PWA](docs/IPHONE.md)
- [Матрица 46 проверяемых типов](docs/METRICS.md)

Для npm test нужен OpenSSL CLI с поддержкой -addext. Пробы используют встроенную SQLite Node 24 для отпечатков. Это отдельные локальные инструменты, без развёртывания production.

## Веб-демо для разработки

После npm ci запустить npm run demo и открыть http://127.0.0.1:3400/ на том же стенде. Начальная страница выдаёт только демонстрационную cookie и открывает /sources. Проверить кнопку «Подключить Gmail», затем «Отключить Gmail». Данные исчезают при перезапуске. Демо не обращается к Google. Не публиковать его через прокси или на VPS.

[Web OAuth и контракт маршрутов](docs/WEB-API.md) · [Архивная Desktop-проба](docs/dev/DESKTOP.md) · [Лабораторная проба LAN](docs/dev/LAN.md)

## Изолированный стенд разработки

Для разработчика в облаке с Docker Compose 2.40+ из корня проекта. Только синтетика. Значения .env.example общедоступны и непригодны для реальных данных.

```sh
docker compose --env-file .env.example up --build -d --wait
curl -fsS http://127.0.0.1:3401/ready
docker compose --env-file .env.example down
npm run test:integration
```

Если npm внутри сборки требует доверенный CA облачного прокси, перед командами задайте `export COMPOSE_FILE=compose.yaml:infra/ca.yaml` на Linux. BuildKit подключит системный набор CA только к шагу установки и сборки. При ограниченном диске выполняйте проверки последовательно.

WEB_PORT меняет локальный порт. POSTGRES_PASSWORD и DB_PASSWORD задают пароли администратора и приложения при первом создании тома. Изменение переменных не ротирует существующие роли. REDIS_PASSWORD используется только внутри сети данных. Команда down сохраняет тома. Интеграционный тест создаёт случайный проект и удаляет только его тома при выходе. Для диагностики используйте `docker compose --env-file .env.example ps`. При сбое зависимости восстановите её командой up выше и дождитесь готовности.

В Compose доступна только стартовая страница разработки. Прототип /sources и имитация OAuth по-прежнему запускаются отдельно через npm run demo.

## Проверки GitHub Actions

CI на push и pull_request использует одноразовый Ubuntu runner, Node 24.22.3 и npm 11.19.1. Последовательно выполняются npm ci, lint, typecheck, unit-тесты, test:integration с отдельным Compose и build. Ошибка шага блокирует последующие проверки. Права ограничены чтением содержимого, ключи развёртывания не требуются.
