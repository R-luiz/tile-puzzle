const playerKey = "tile-puzzle-traffic-id";
const gameOrigin = "https://puzzle.robinluiz.fr";
let lastSent = -Infinity;

/** The identifier exists only if the player has opted in; all tabs share it. */
export function initTraffic(input: HTMLInputElement): void {
  function sync(): void {
    try {
      input.checked = !!localStorage.getItem(playerKey);
    } catch {
      input.checked = false;
      input.disabled = true;
    }
  }
  sync();
  window.addEventListener("storage", sync);
  window.addEventListener("pageshow", sync);
  input.addEventListener("change", () => {
    try {
      if (!input.checked) localStorage.removeItem(playerKey);
      else if (!localStorage.getItem(playerKey)) localStorage.setItem(playerKey, crypto.randomUUID());
      lastSent = -Infinity;
    } catch {
      input.disabled = true;
    }
    sync();
  });
}

export function recordMove(): void {
  const now = performance.now();
  if (location.origin !== gameOrigin || now - lastSent < 10_000) return;
  try {
    const id = localStorage.getItem(playerKey);
    if (!id) return;
    lastSent = now;
    void fetch("https://puzzle-stats.robinluiz.fr/move", {
      method: "POST", body: id, credentials: "omit", referrerPolicy: "no-referrer", keepalive: true,
    }).catch(() => {});
  } catch { /* Storage or network policy must never interrupt the game. */ }
}
