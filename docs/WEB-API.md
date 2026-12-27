# Контракт прототипа источников

[OpenAPI](openapi.json) описывает текущую часть Fastify. Пример браузерного сценария после входа владельца на условном https://hub.example.org.

1. GET /sources с действующей cookie __Host-hub возвращает HTML с no-store. Manifest и иконка не содержат данных владельца.
2. Форма без параметров отправляет POST /v1/auth/gmail/start с Origin текущего сайта. Ответ 303 ведёт к Google с PKCE и state. Неверный Host даёт 400, отсутствующий или чужой Origin — 403, недействительная сессия — 401.
3. GET /v1/auth/gmail/callback?code=EXAMPLE&state=EXAMPLE принимает одноразовые параметры только исходной сессии. Успех перенаправляет на /sources. Отказ ведёт на /sources?result=denied, просроченный или повторный запрос на /sources?result=expired, ошибка обмена на /sources?result=error. Никакая часть ответа провайдера не выводится в HTML.
4. POST /v1/auth/gmail/disconnect с тем же Origin удаляет локальное подключение и перенаправляет на /sources. Запросы на отзыв прав у Google не отправляются.

В демо используются отдельная cookie demo и имитация Google. Контракт production расширить при подключении 1.4–1.5 и 1.10.

## Служебные маршруты Compose

GET /health проверяет процесс и возвращает 200 с `{"status":"ok"}`. GET /ready возвращает тот же ответ при готовности или 503 с `{"status":"unavailable"}` при отказе. API проверяет SQL и PING, worker дополнительно проверяет свой heartbeat, web проверяет API. Эти маршруты доступны без cookie, не раскрывают состояние отдельных зависимостей и не включают демо.

## Владелец 1.4

Внутренний API активирует POST-маршруты при заданной конфигурации одного зарегистрированного passkey. Все четыре требуют точного Host и Origin (например, hub.example.org и https://hub.example.org). Authorization запрещён, CORS не разрешён. Ответы no-store, логи Fastify отключены.

1. POST /v1/auth/options без тела устанавливает __Host-challenge на 60 секунд и возвращает параметры для navigator.credentials.get с обязательным userVerification. Не более 20 запросов за календарную минуту на владельца.
2. POST /v1/auth/verify принимает сериализованный PublicKeyCredential (application/json, до 12 КиБ). Передайте результат credential.toJSON() из того же браузера с cookie. Принятый ответ 204 устанавливает __Host-hub на восемь часов. Повтор challenge даёт 401.
3. POST /v1/auth/device с cookie и телом `{"device":"00000000-0000-4000-8000-000000000003","action":"rotate"}` выдаёт токен один раз. Предыдущий перестаёт действовать. С action=revoke ответ {}. Разрешена только запись POST /v1/health/batches (сам маршрут запланирован в 1.8). Срок 90 дней.
4. POST /v1/auth/logout без тела отзывает текущую сессию и очищает cookie. Токены устройств отзываются отдельно.

Прототип Gmail использует отдельную точку запуска. Переход из Google при SameSite=Strict потребует отдельной привязки callback к сессии в 1.10.
