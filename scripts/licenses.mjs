// Collects the license texts of everything that ships to the browser into licenses.html
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const seen = new Map(), queue = Object.keys(read("package.json").dependencies);
while (queue.length) {
  const name = queue.shift(), dir = `node_modules/${name}`;
  if (seen.has(name) || !existsSync(`${dir}/package.json`)) continue;
  const p = read(`${dir}/package.json`);
  const files = readdirSync(dir).filter(f => /^(licen[sc]e|ofl)/i.test(f));
  const source = p.homepage ?? (typeof p.repository === "string" ? p.repository : p.repository?.url) ?? `https://www.npmjs.com/package/${name}`;
  seen.set(name, { version: p.version, license: p.license, source: source.replace(/^git\+/, ""), text: files.map(f => readFileSync(`${dir}/${f}`, "utf8").trim()).join("\n\n") || "(license text at the source address)" });
  queue.push(...Object.keys(p.dependencies ?? {}));
}
// Compiled into the stylesheet
if (existsSync("node_modules/tailwindcss/LICENSE")) seen.set("tailwindcss", { version: read("node_modules/tailwindcss/package.json").version, license: "MIT", source: "https://tailwindcss.com", text: readFileSync("node_modules/tailwindcss/LICENSE", "utf8").trim() });
const items = [...seen.keys()].sort().map(k => {
  const c = seen.get(k);
  return `      <details><summary><bdi>${esc(k)} ${esc(c.version)}</bdi> <bdi>(${esc(c.license)})</bdi></summary><p dir="ltr">${esc(c.source)}</p><pre dir="ltr" lang="en">${esc(c.text)}</pre></details>`;
}).join("\n");
writeFileSync("licenses.html", `<!DOCTYPE html>
<html lang="he" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#1a080c" />
    <meta name="description" content="רישיונות הקוד הפתוח של משחק הקלפים מלך הבסרה." />
    <title>רישיונות קוד פתוח | מלך הבסרה</title>
    <link rel="icon" type="image/svg+xml" href="/icon.svg" />
    <link rel="stylesheet" href="/src/pages.css" />
  </head>
  <body>
    <main>
      <a class="back" href="/">חזרה למשחק</a>
      <h1>רישיונות קוד פתוח</h1>
      <p class="lead">המשחק נבנה בעזרת הרכיבים האלה. תודה ליוצרים שלהם. לחצו על שם כדי לקרוא את הרישיון.</p>

${items}

      <nav aria-label="עמודים נוספים">
        <a href="/">חזרה למשחק</a>
        <a href="/privacy.html">מדיניות פרטיות</a>
        <a href="/terms.html">תנאי שימוש</a>
        <a href="/accessibility.html">הצהרת נגישות</a>
        <a href="/support.html">תמיכה</a>
        <a href="/licenses.html" aria-current="page">רישיונות קוד פתוח</a>
      </nav>
    </main>
  </body>
</html>
`);
console.log(`licenses.html: ${seen.size} components`);
