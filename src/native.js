// Things that only the installed phone app can do. In a browser nothing here is downloaded.
export const isNative = !!window.Capacitor?.isNativePlatform?.();
export const SITE_URL = "https://basra-card-game-orpin.vercel.app"; // invitations always point here

if (isNative) {
  // The app fills the whole screen, so it has to keep clear of the notch and the home bar (see index.css)
  document.documentElement.classList.add("native");
  document.querySelector("meta[name=viewport]")?.setAttribute("content", "width=device-width, initial-scale=1.0, viewport-fit=cover");
}

const haptics = isNative ? import("@capacitor/haptics").catch(() => null) : null;
const share = isNative ? import("@capacitor/share").catch(() => null) : null;

// Android's back button or gesture: closes the topmost open thing. With nothing open, the app goes to the background
const backStack = [];
export function onBack(handler) {
  backStack.push(handler);
  return () => { backStack.splice(backStack.lastIndexOf(handler), 1); };
}
if (isNative && window.Capacitor.getPlatform() === "android") {
  import("@capacitor/app").then(({ App }) => App.addListener("backButton", () => {
    const close = backStack[backStack.length - 1];
    close ? close() : App.minimizeApp();
  })).catch(() => {});
}

// kind: "play" | "capture" | "basra" | "theirBasra"
const WEB_PATTERNS = { play: 12, capture: 25, basra: [35, 50, 35, 50, 120], theirBasra: 60 };
export async function vibrate(kind) {
  try {
    if (!isNative) { navigator.vibrate?.(WEB_PATTERNS[kind]); return; }
    const { Haptics, ImpactStyle, NotificationType } = await haptics;
    if (kind === "basra") await Haptics.notification({ type: NotificationType.Success });
    else if (kind === "theirBasra") await Haptics.notification({ type: NotificationType.Warning });
    else await Haptics.impact({ style: kind === "capture" ? ImpactStyle.Medium : ImpactStyle.Light });
  } catch { /* not supported on this phone */ }
}

// The phone's own share sheet
export async function shareInvite(text, url) {
  try { await (await share).Share.share({ text, url }); } catch { /* closed without sharing */ }
}
