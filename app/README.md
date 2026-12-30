# האפליקציה לאייפון ולאנדרואיד

עוטפת את המשחק שב-`../dist` עם [Capacitor](https://capacitorjs.com). כל הקבצים בתוך האפליקציה, ולכן משחק נגד המחשב עובד גם בלי אינטרנט.

```bash
npm ci && npm run build        # בתיקייה הראשית
cd app && npm ci && npm run sync   # Node 24
```

לאנדרואיד: `npm run sync` מעדכן גם את `android/`. הבנייה והבדיקה בטלפון מדומה רצות ב-`.github/workflows/android.yml`, והתוצאות עולות לענף `android-preview`.

הבנייה לאייפון והבדיקה בסימולטור רצות ב-GitHub Actions (`.github/workflows/ios.yml`), בלי צורך ב-Mac. התוצאות עולות לענף `ios-preview`.
מפתחות של אפל ושל גוגל לא נשמרים במאגר, רק ב-GitHub Secrets.
