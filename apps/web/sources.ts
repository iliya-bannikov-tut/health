export const icon =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="17" fill="#104c44"/><path d="M10 34h12l7-16 8 28 6-12h11" fill="none" stroke="#baffcb" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/></svg>';
export const manifest = {
	id: "/sources",
	name: "Personal Health Hub",
	short_name: "Health Hub",
	lang: "ru",
	display: "standalone",
	scope: "/",
	start_url: "/sources",
	theme_color: "#104c44",
	background_color: "#f5f7f5",
	icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
};
const errors = {
	queued: "Задание принято.",
	denied: "Google не предоставил доступ. Вы можете повторить подключение.",
	expired: "Запрос истёк или уже использован. Начните подключение заново.",
	error: "Не удалось сохранить доступ к Gmail. Повторите попытку.",
};
export function page(
	demo: boolean,
	connected: boolean,
	error?: keyof typeof errors,
	content?: string,
) {
	return `<!doctype html>
<html lang="ru"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Источники данных · Health Hub</title>
<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon.svg">
<meta name="theme-color" content="#104c44">
<style>
*{box-sizing:border-box}
body{margin:0;background:#f5f7f5;color:#152f2b;font:16px/1.55 system-ui,sans-serif}
header{background:#104c44;color:white}
.wrap{width:min(900px,90%);margin:auto}
header .wrap,.row,.brand{display:flex;gap:12px;align-items:center}
header .wrap,.row{justify-content:space-between;flex-wrap:wrap}
header .wrap{padding:18px 0}
.brand{font-weight:680;font-size:21px;letter-spacing:-.6px}
small{font-size:14px}
main{padding:clamp(28px,6vw,70px) 0}
h1,h2,p{margin:0}
h1{font-size:clamp(29px,5vw,44px);letter-spacing:-.04em;line-height:1.14}
h2{font-size:22px;letter-spacing:-.03em}
p{color:#526560;margin-top:10px;max-width:60ch}
article{margin-top:20px;padding:clamp(18px,4vw,34px);border:1px solid #dce4df;border-radius:22px;background:white}
.badge{border-radius:24px;background:#eff2f1;color:#475853;padding:5px 12px;font-size:14px}
.on{background:#dbf5e4;color:#155839}
button{margin-top:22px;min-height:48px;font:inherit;font-weight:600;cursor:pointer;border:none;border-radius:12px;padding:12px 22px;color:white;background:#104c44}
button:hover{background:#21685d}
button:focus-visible{outline:3px solid #b05c00;outline-offset:4px}
aside{background:#fff3d7;color:#68480a;border-radius:12px;padding:14px 18px;margin-top:20px}
@media(max-width:480px){button{width:100%}}
.quiet{background:#edf3f1;color:#17463f}
label{display:block;margin-top:18px}
input{display:block;width:100%;min-width:0;background:transparent;border:1px solid #84928f;padding:12px;border-radius:10px;color:inherit;font:inherit}
@media(prefers-color-scheme:dark){body{background:#111f1e;color:#edfaf5}article{background:#19302e;border-color:#31514b}p{color:#bfd1cd}button{background:#abf2d8;color:#123932}button:hover{background:#85dfc4}}
</style>${content ? '<script defer src="/portal.js"></script>' : ""}</head>
<body><header><div class="wrap"><div class="brand"><img width="38" height="38" src="/icon.svg" alt="">Health Hub</div><small>${demo ? "Демо" : "Личный кабинет"}</small></div></header>
<main class="wrap">${
		content
			? `${error ? `<aside role="status">${errors[error]}</aside>` : ""}${content}`
			: `<h1>Источники данных</h1>
<p>Управляйте доступом к чекам и показателям здоровья.</p>
${demo ? "<aside>Тестовый режим. Подключение имитируется, письма и измерения не загружаются.</aside>" : ""}
${error ? `<aside role="alert">${errors[error]}</aside>` : ""}
<article><div class="row"><h2>Gmail</h2><span class="badge ${connected ? "on" : ""}">${connected ? "Доступ сохранён" : "Не подключено"}</span></div>
<p>Для поиска чеков GrabFood и GrabMart Google запрашивает доступ на чтение всей почты. Сервис не может отправлять или удалять письма.</p>
${connected ? "<p>Импорт пока не запущен.</p>" : ""}
<form method="post" action="/v1/auth/gmail/${connected ? "disconnect" : "start"}"><button type="submit">${connected ? "Отключить Gmail" : "Подключить Gmail"}</button></form></article>
<article><div class="row"><h2>Apple Health</h2><span class="badge">Ожидает настройки</span></div>
<p>Передача через «Команды» на iPhone. Подключение станет доступно после настройки защищённого приёма данных.</p></article>
`
	}</main></body></html>`;
}
