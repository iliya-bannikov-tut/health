import type { Overview } from "../../packages/contracts/sources.ts";

const labels = {
	gmail: "Gmail",
	shortcuts: "Apple Health",
	scale: "Весы через HealthKit",
	nutrition: "Каталог нутриентов",
};
const description = {
	connected: "Подключено",
	stale: "Данные устарели",
	error: "Ошибка обновления",
	not_available: "Недоступно",
	no_data: "Нет данных",
	needs_action: "Требуется действие",
};
const reasons = {
	connected: "",
	stale: "Проверьте доступ и время последней отправки.",
	error: "Не удалось завершить обновление. Сервис повторит попытку.",
	not_available: "Источник не подключён.",
	no_data: "Подключение есть, данные ещё не поступили.",
	needs_action: "Подключите источник заново.",
};
const stamp = (iso: string | null) =>
	iso
		? `${new Date(iso).toLocaleString("ru", { timeZone: "UTC" })} UTC`
		: "ещё не было";
export const signIn = `<h1>Вход владельца</h1><article><h2>Личный кабинет</h2><p>Подтвердите вход зарегистрированным ключом доступа.</p><button id="login">Войти с ключом доступа</button><p role="status" id="notice"></p></article>
<article><details><summary>Первый вход или замена ключа</summary>
<p>Введите одноразовый код из защищённой консоли. После регистрации старый ключ, сеансы и доступ устройств будут отозваны.</p>
<label>Код на 10 минут<input id="ticket" type="password" maxlength="64" autocomplete="off" autocapitalize="none" spellcheck="false" style="width:100%;font-size:16px"></label>
<button id="register">Создать ключ доступа</button><p id="result" role="status"></p></details></article>
<article><h2>Установка на iPhone</h2><p>Откройте сайт в Safari, нажмите «Поделиться» → «На экран Домой» → «Добавить». В приложении войдите с тем же ключом.</p></article>`;
export function dashboard(data: Overview, gmail: boolean) {
	const cards = data.sources
		.map((item) => {
			const active = ["connected", "stale", "error", "no_data"].includes(
				item.status,
			);
			const actions = active && ["gmail", "shortcuts"].includes(item.id);
			return `<article><div class="row"><h2>${labels[item.id]}</h2><span class="badge ${item.status === "connected" ? "on" : ""}">${description[item.status]}</span></div>
 <p>${reasons[item.status]}</p>
 ${item.id === "gmail" || item.id === "shortcuts" ? `<p>Последняя синхронизация • ${stamp(item.lastSuccess)}<br>Записей • ${item.count}${item.lagSeconds === null ? "" : ` · Прошло минут • ${Math.floor(item.lagSeconds / 60)}`}</p>` : ""}
 ${item.id === "gmail" && !active && gmail ? '<p>Google запрашивает доступ на чтение всей почты для поиска чеков GrabFood и GrabMart. Отправка и удаление писем недоступны.</p><form method="post" action="/v1/auth/gmail/start"><button>Подключить Gmail</button></form>' : ""}
 ${item.id === "shortcuts" ? "<p>Передача через «Команды» на iPhone. Пересчёт обрабатывает уже полученные данные.</p>" : ""}
 ${actions ? `<div class="row"><button data-resync="${item.id}">${item.id === "gmail" ? "Проверить почту" : "Пересчитать данные"}</button><button class="quiet" data-remove="${item.id}">Отключить ${labels[item.id]}</button></div>` : ""}
 </article>`;
		})
		.join("");
	return `<div class="row"><h1>Источники данных</h1><button class="quiet" id="logout">Выйти</button></div>
 <p role="status" id="notice"></p>
 <article><h2>Обработка</h2><p>В очереди • ${data.queue.pending} · Отказы • ${data.queue.dead} · Ожидание • ${data.queue.lagSeconds} с</p><p>Контроль • ${stamp(data.checkedAt)}</p></article>
 ${cards}
 <article><h2>Настройки суток</h2><form id="settings"><label>Часовой пояс<input name="zone" required list="zones" placeholder="Asia/Bangkok"></label><datalist id="zones"></datalist><label>Начало дня<input name="boundary" type="time" required></label><button>Сохранить</button><p id="saved" role="status"></p></form></article>`;
}

// Served as a same-origin script. No token or user data is interpolated.
export function browser() {
	window.addEventListener("pageshow", (event) => {
		if (event.persisted) location.reload();
	});
	const encode = (value: ArrayBuffer) =>
		btoa(String.fromCharCode(...new Uint8Array(value)))
			.replaceAll("+", "-")
			.replaceAll("/", "_")
			.replace(/=+$/, "");
	const notice = document.querySelector("#notice") as HTMLElement;
	async function request(url: string, method = "POST", data?: unknown) {
		const res = await fetch(url, {
			method,
			headers: data ? { "content-type": "application/json" } : {},
			body: data ? JSON.stringify(data) : undefined,
		});
		if (!res.ok) throw Error();
		return res.status === 204 ? undefined : res.json();
	}
	const failure = () => {
		notice.textContent =
			"Не удалось выполнить запрос. Проверьте вход и повторите попытку.";
	};
	document.querySelector("#register")?.addEventListener("click", async () => {
		const field = document.querySelector("#ticket") as HTMLInputElement;
		const result = document.querySelector("#result") as HTMLElement;
		const code = field.value.trim();
		field.value = "";
		try {
			const options = await request("/v1/auth/enroll", "POST", { code });
			const publicKey =
				PublicKeyCredential.parseCreationOptionsFromJSON(options);
			const key = (await navigator.credentials.create({
				publicKey,
			})) as PublicKeyCredential;
			const response = key.response as AuthenticatorAttestationResponse;
			await request("/v1/auth/confirm", "POST", {
				code,
				id: key.id,
				rawId: encode(key.rawId),
				type: key.type,
				clientExtensionResults: {},
				response: {
					clientDataJSON: encode(response.clientDataJSON),
					attestationObject: encode(response.attestationObject),
				},
			});
			result.textContent = "Ключ создан. Нажмите «Войти с ключом доступа».";
		} catch {
			result.textContent = "Проверьте код и поддержку ключей в Safari.";
		}
	});
	document.querySelector("#login")?.addEventListener("click", async () => {
		try {
			const options = await request("/v1/auth/options");
			const publicKey =
				PublicKeyCredential.parseRequestOptionsFromJSON(options);
			const credential = (await navigator.credentials.get({
				publicKey,
			})) as PublicKeyCredential;
			const proof = credential.response as AuthenticatorAssertionResponse;
			await request("/v1/auth/verify", "POST", {
				id: credential.id,
				rawId: encode(credential.rawId),
				type: credential.type,
				clientExtensionResults: {},
				response: {
					clientDataJSON: encode(proof.clientDataJSON),
					authenticatorData: encode(proof.authenticatorData),
					signature: encode(proof.signature),
					userHandle: proof.userHandle ? encode(proof.userHandle) : null,
				},
			});
			location.assign("/sources");
		} catch {
			failure();
		}
	});
	document.querySelector("#logout")?.addEventListener("click", () =>
		request("/v1/auth/logout")
			.then(() => location.assign("/login"))
			.catch(failure),
	);
	for (const btn of document.querySelectorAll<HTMLButtonElement>(
		"[data-resync],[data-remove]",
	)) {
		btn.onclick = async () => {
			const id = btn.dataset.remove ?? btn.dataset.resync;
			if (
				btn.dataset.remove &&
				!confirm("Отключить источник? Полученные данные останутся в кабинете.")
			)
				return;
			try {
				await request(
					`/v1/sources/${id}${btn.dataset.remove ? "" : "/resync"}`,
					btn.dataset.remove ? "DELETE" : "POST",
				);
				location.assign(
					btn.dataset.remove ? "/sources" : "/sources?result=queued",
				);
			} catch {
				failure();
			}
		};
	}
	const form = document.querySelector<HTMLFormElement>("#settings");
	if (!form) return;
	const zone = form.querySelector<HTMLInputElement>("[name=zone]");
	const boundary = form.querySelector<HTMLInputElement>("[name=boundary]");
	if (!zone || !boundary) return;
	const zones = document.querySelector("#zones");
	for (const name of ["UTC", ...Intl.supportedValuesOf("timeZone")]) {
		zones?.append(new Option(name, name));
	}
	request("/v1/settings", "GET")
		.then(({ settings }) => {
			zone.value = settings.timezone;
			boundary.value = settings.dayBoundary;
		})
		.catch(failure);
	form.onsubmit = async (event) => {
		event.preventDefault();
		const status = document.querySelector("#saved") as HTMLElement;
		try {
			await request("/v1/settings", "PATCH", {
				timezone: zone.value,
				dayBoundary: boundary.value,
			});
			status.textContent = "Настройки сохранены. Показатели будут пересчитаны.";
		} catch {
			status.textContent = "Проверьте название часового пояса и время.";
		}
	};
}
