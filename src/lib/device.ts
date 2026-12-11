const DEVICE_ID_KEY = "bh_device_id";

// The device id is what scopes a guest's trips, so it has to be unguessable -- crypto-random, not
// Math.random(). Ids already stored on a device are kept as-is so no guest loses their trips.
function generateDeviceId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return "dev-" + crypto.randomUUID();
  }
  return "dev-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function getDeviceId(): string {
  const existing = localStorage.getItem(DEVICE_ID_KEY);
  if (existing) return existing;
  const id = generateDeviceId();
  localStorage.setItem(DEVICE_ID_KEY, id);
  return id;
}
