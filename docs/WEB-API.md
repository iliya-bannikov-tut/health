# Контракт прототипа источников

[OpenAPI](openapi.json) описывает текущую часть Fastify. Пример браузерного сценария после входа владельца на условном https://hub.example.org.

1. GET /sources с действующей cookie __Host-hub возвращает HTML с no-store. Manifest и иконка не содержат данных владельца.
2. Форма без параметров отправляет POST /v1/auth/gmail/start с Origin текущего сайта. Ответ 303 ведёт к Google с PKCE и state. Неверный Host даёт 400, отсутствующий или чужой Origin — 403, недействительная сессия — 401.
3. GET /v1/auth/gmail/callback?code=EXAMPLE&state=EXAMPLE принимает одноразовые параметры только исходной сессии. Успех перенаправляет на /sources. Отказ ведёт на /sources?result=denied, просроченный или повторный запрос на /sources?result=expired, ошибка обмена на /sources?result=error. Никакая часть ответа провайдера не выводится в HTML.
4. POST /v1/auth/gmail/disconnect с тем же Origin удаляет локальное подключение и перенаправляет на /sources. Запросы на отзыв прав у Google не отправляются.

В демо используются отдельная cookie demo и имитация Google. Контракт production расширить при подключении 1.4–1.5 и 1.10.
