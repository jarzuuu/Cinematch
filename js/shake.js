export function onShake(callback, { threshold = 22, cooldown = 1200 } = {}) {
  let last = null, hits = [], fired = 0;
  window.addEventListener('devicemotion', (e) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x === null) return;
    const now = Date.now();
    if (last) {
      const delta = Math.abs(a.x - last.x) + Math.abs(a.y - last.y) + Math.abs(a.z - last.z);
      if (delta > threshold) hits = [...hits.filter((t) => now - t < 500), now];
      if (hits.length >= 2 && now - fired > cooldown) { fired = now; hits = []; callback(); }
    }
    last = { x: a.x, y: a.y, z: a.z };
  });
}
// iOS wymaga zgody po kliknięciu; na Androidzie nic się nie dzieje
export function askMotionPermission() {
  window.DeviceMotionEvent?.requestPermission?.().catch(() => {});
}
