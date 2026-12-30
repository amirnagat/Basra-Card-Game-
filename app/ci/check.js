// Runs only in the simulator check (added by the workflows in .github), never in the real app
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const press = (t) => [...document.querySelectorAll("button")].find(b => b.innerText.includes(t))?.click();
const say = (k, v) => console.log(`CHECK ${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
window.addEventListener("error", (e) => say("error", e.message));
window.addEventListener("unhandledrejection", (e) => say("rejection", String(e.reason)));
(async () => {
  await wait(4000);
  const s = getComputedStyle(document.getElementById("root")), e = document.querySelector("#root > div").getBoundingClientRect();
  say("native", document.documentElement.classList.contains("native"));
  say("origin", location.origin);
  say("insets", [s.paddingTop, s.paddingBottom, innerHeight, Math.round(e.top), Math.round(e.bottom)]);
  say("plugins", ["Haptics", "Share"].map(p => window.Capacitor.isPluginAvailable(p)));
  say("shot", "home"); await wait(6000);
  press("שחק נגד המחשב"); await wait(3000);
  document.querySelector(".card-face.cursor-pointer")?.click(); await wait(500);
  for (let i = 0; i < 40; i++) { // a slow emulator needs time to deal
    const cards = [...document.querySelectorAll(".card-face.cursor-pointer")];
    if (cards.length && cards.every(c => +getComputedStyle(c).opacity > .9 && c.getBoundingClientRect().bottom <= innerHeight + 5)) break;
    await wait(500);
  }
  await wait(3000);
  say("hand", [...document.querySelectorAll(".card-face.cursor-pointer")].map(c => { const r = c.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }));
  say("shot", "game"); await wait(6000);
  say("saved", !!localStorage.getItem("basra-game"));
  const r = await fetch("https://basra-server.nagat1700.workers.dev/health").then(r => r.status, () => "blocked"); say("server", r);
  for (const page of ["privacy", "terms", "accessibility", "licenses", "support"]) say(page, (await (await fetch(`/${page}.html`)).text()).match(/<title>(.*?)</)?.[1] ?? "missing");
  localStorage.clear(); location.hash = ""; sessionStorage.step = "2";
  document.querySelector('[aria-label="תפריט"]').click(); await wait(500); press("חזרה לתפריט"); await wait(700); press("כן, לצאת"); await wait(1000);
  press("הזמן חבר"); await wait(4000);
  say("room code shown", /\d{3} \d{3}/.test(document.body.innerText));
  say("invite", decodeURIComponent(document.querySelector('a[href*="wa.me"]')?.href ?? "none").replace(/#.*/, "#..."));
  say("shot", "invite"); await wait(6000);
  press("ביטול"); await wait(500);
  if (window.Capacitor.getPlatform() === "android") { // the workflow presses the real back button after each "back" line
    const step = async (name, test) => { say("back", name); for (let i = 0; i < 40 && !test(); i++) await wait(500); say(`back ${name}`, test()); await wait(1200); };
    const dialog = () => !!document.querySelector("[role=dialog]"), sees = (t) => document.body.innerText.includes(t);
    press("שחק נגד המחשב"); await wait(2500);
    await step("asks", dialog); await step("stays", () => !dialog());
    document.querySelector('[aria-label="תפריט"]').click(); await wait(500); press("חזרה לתפריט"); await wait(700); press("כן, לצאת"); await wait(1200);
    press("חוקי המשחק"); await wait(1000); await step("closes rules", () => !dialog() && sees("הזמן חבר"));
    const r = document.querySelector('a[href*="support"]').getBoundingClientRect();
    say("tap", `${Math.round((r.left + r.width / 2) / innerWidth * 1000)} ${Math.round((r.top + r.height / 2) / innerHeight * 1000)} ${innerHeight} ${devicePixelRatio}`); return;
  }
  location.href = "/support.html"; 
})();
