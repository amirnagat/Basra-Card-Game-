# שרת המשחק אונליין

Cloudflare Worker עם Durable Object לכל שולחן. השרת מחלק את הקלפים, בודק כל מהלך ושולח לכל שחקן רק את מה שמותר לו לראות. החוקים עצמם ב-`src/engine.js`, אותו קובץ שבו משתמש המשחק בדפדפן.

## העלאה דרך האתר של Cloudflare

1. Workers & Pages ← Create ← Import a repository, ולבחור את ה-repo הזה.
2. Project name: `basra-server`
3. Root directory (path): `server`
4. Deploy command: `npx wrangler deploy`

הכתובת שמתקבלת נכנסת ל-`VITE_SERVER_URL` באתר, ול-`connect-src` ב-`vercel.json` (גם https וגם wss).

## הרצה מקומית

```bash
npm install
npx wrangler dev --var ALLOWED_ORIGINS:http://localhost:4199 --var TURN_SECONDS:4 --var AWAY_SECONDS:6 --var SHORT_CODE_SECONDS:8
node test/protocol.test.mjs
```
