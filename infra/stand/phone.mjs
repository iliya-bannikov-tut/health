// Ephemeral CI browser, virtual platform credential, no screenshots or personal data.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const port = readFileSync(process.argv[2], "utf8").split("\n")[0];
const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
const ws = new WebSocket(tabs.find(t => t.type === "page").webSocketDebuggerUrl);
await once(ws, "open");
ws.addEventListener("message", event => {
  const data = JSON.parse(event.data);
  if(data.method === "Network.responseReceived") {
    const {status,url} = data.params.response;
    if(url.startsWith("https://hub.example.org:19443/"))
      console.log(new URL(url).pathname, status);
  }
});
let id = 0;
async function send(method, params = {}) {
  ws.send(JSON.stringify({ id: ++id, method, params }));
  for (;;) {
    const [event] = await once(ws, "message");
    const data = JSON.parse(event.data);
    if (data.id !== id) continue;
    assert(!data.error, method);
    return data.result;
  }
}
async function js(expression) {
  const res = await send("Runtime.evaluate", {expression, awaitPromise:true,userGesture:true, returnByValue:true});
  assert(!res.exceptionDetails, "page script failed");
  return res.result.value;
}
async function wait(expression, label) {
  for(let i=0;i<100;i++) {
    await delay(100);
    if(await js(expression)) return;
  }
  throw Error(label);
}
async function widths() {
  for(const width of [360,390,1280]) {
    await send("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:2,mobile:true});
    await delay(100);
    assert(await js("document.documentElement.scrollWidth <= innerWidth && innerWidth === " + width), "overflow " + width);
  }
}
await send("Network.enable");
await send("WebAuthn.enable");
await send("WebAuthn.addVirtualAuthenticator", { options:{
  protocol:"ctap2",transport:"internal",hasResidentKey:true,
  hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true
}});
await send("Page.navigate",{url:"https://hub.example.org:19443/sources"});
await wait("!!document.querySelector('#login') && document.readyState==='complete'", "login");
await js("document.querySelector('details').open=true");
await widths();
assert.match(process.env.TEST_CODE,/^[0-9a-f]{64}$/);
await js("document.querySelector('#ticket').value=" + JSON.stringify(process.env.TEST_CODE) + ";document.querySelector('#register').click()");
await wait("document.querySelector('#result')?.textContent.includes('Ключ создан')", "enrollment");
await delay(500);
await js("document.querySelector('#login').click()");
await wait("!!document.querySelector('#logout')", "signed session");
await widths();
const times = await js(`(async () => {
  const samples = [];
  for (let i = 0; i < 21; i++) {
    const start = performance.now();
    const res = await fetch("/sources", {redirect:"error", cache:"no-store"});
    if (!res.ok || !(res.headers.get("cache-control") || "").includes("no-store")) throw Error();
    await res.arrayBuffer();
    if (i) samples.push(performance.now() - start);
  }
  return samples.sort((a,b) => a-b);
})()`);
console.log("Synthetic warm dashboard p95 ms", Math.round(times[18]));
assert(times[18] < 2000);
await js("document.querySelector('#logout').click()");
await wait("!!document.querySelector('#login')", "logout");
ws.close();
console.log("HTTPS registration, signed login, private dashboard and logout at 360/390/1280 passed");
