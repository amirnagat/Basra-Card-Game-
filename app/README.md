# האפליקציה לאייפון

עוטפת את המשחק שב-`../dist` עם [Capacitor](https://capacitorjs.com). כל הקבצים בתוך האפליקציה, ולכן משחק נגד המחשב עובד גם בלי אינטרנט.

```bash
npm ci && npm run build        # בתיקייה הראשית
cd app && npm ci && npm run sync   # Node 24
```

הבנייה והבדיקה בסימולטור רצות ב-GitHub Actions (`.github/workflows/ios.yml`), בלי צורך ב-Mac. התוצאות עולות לענף `ios-preview`.
מפתחות של אפל לא נשמרים במאגר, רק ב-GitHub Secrets.
