const legacyKey = "tile-puzzle-traffic-id";
const settingKey = "tile-puzzle-traffic-v2";
const lifetime = 30 * 86_400_000;
const gameOrigin = "https://puzzle.robinluiz.fr";
let lastSent = -Infinity;
let storageFailed = false;

function privacyRequested(): boolean {
  return navigator.doNotTrack === "1" ||
    (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

// A missing setting means enabled, not yet counted. Never allocate an ID for a menu visit.
export function initTraffic(input: HTMLInputElement): void {
  function sync(): void {
    try {
      const setting = localStorage.getItem(settingKey);
      const forcedOff = privacyRequested();
      input.disabled = forcedOff || storageFailed;
      input.checked = input.disabled || setting === "off";
      if (forcedOff || setting === "off") localStorage.removeItem(legacyKey);
      if (setting && setting !== "off" && (forcedOff || !(Number(setting.split(":")[0]) > Date.now()))) {
        localStorage.removeItem(settingKey);
      }
    } catch {
      storageFailed = true;
      input.checked = true;
      input.disabled = true;
    }
  }
  sync();
  window.addEventListener("storage", sync);
  window.addEventListener("pageshow", sync);
  input.addEventListener("change", () => {
    try {
      if (input.checked) {
        localStorage.setItem(settingKey, "off");
        localStorage.removeItem(legacyKey);
      } else localStorage.removeItem(settingKey);
      lastSent = -Infinity;
    } catch {
      storageFailed = true;
    }
    sync();
  });
}

export function recordMove(): void {
  const now = performance.now();
  if (location.origin !== gameOrigin || now - lastSent < 10_000 || storageFailed || privacyRequested()) return;
  try {
    const setting = localStorage.getItem(settingKey);
    if (setting === "off") return;
    const [expires, previous] = (setting ?? "").split(":");
    let id = previous;
    if (!id || !(Number(expires) > Date.now())) {
      id = localStorage.getItem(legacyKey) ?? crypto.randomUUID();
      localStorage.setItem(settingKey, `${Date.now() + lifetime}:${id}`);
      localStorage.removeItem(legacyKey);
    }
    lastSent = now;
    void fetch("https://puzzle-stats.robinluiz.fr/move", {
      method: "POST", body: id, credentials: "omit", referrerPolicy: "no-referrer", keepalive: true,
    }).catch(() => {});
  } catch { /* Storage or network policy must never interrupt the game. */ }
}
