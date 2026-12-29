// Collects the license texts of everything that ships to the browser into public/licenses.txt
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const seen = new Map(), queue = Object.keys(read("package.json").dependencies);
while (queue.length) {
  const name = queue.shift(), dir = `node_modules/${name}`;
  if (seen.has(name) || !existsSync(`${dir}/package.json`)) continue;
  const p = read(`${dir}/package.json`);
  const files = readdirSync(dir).filter(f => /^(licen[sc]e|ofl)/i.test(f));
  const source = p.homepage ?? (typeof p.repository === "string" ? p.repository : p.repository?.url) ?? `https://www.npmjs.com/package/${name}`;
  seen.set(name, `${name} ${p.version}\nLicense: ${p.license}\nSource: ${source.replace(/^git\+/, "")}\n\n${files.map(f => readFileSync(`${dir}/${f}`, "utf8").trim()).join("\n\n") || "(license text at the source address)"}`);
  queue.push(...Object.keys(p.dependencies ?? {}));
}
// Compiled into the stylesheet
if (existsSync("node_modules/tailwindcss/LICENSE")) seen.set("tailwindcss", `tailwindcss ${read("node_modules/tailwindcss/package.json").version}\nLicense: MIT\nSource: https://tailwindcss.com\n\n${readFileSync("node_modules/tailwindcss/LICENSE", "utf8").trim()}`);
writeFileSync("public/licenses.txt", `Basra uses the open source components below. Thank you to their authors.\n\n${[...seen.keys()].sort().map(k => seen.get(k)).join(`\n\n${"=".repeat(78)}\n\n`)}\n`);
console.log(`licenses.txt: ${seen.size} components`);
