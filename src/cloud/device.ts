const DEVICE_KEY = 'cfc:device-id';

const newId = () => typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : `dev-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

// 本地双标签模拟的是两台独立设备。存储不可用时也为每个页面保留独立身份。
const pageDeviceId = newId();

export function getDeviceId(localTab = false): string {
  if (localTab) return pageDeviceId;
  try {
    const existing = window.localStorage.getItem(DEVICE_KEY);
    if (existing) return existing;
    window.localStorage.setItem(DEVICE_KEY, pageDeviceId);
    return pageDeviceId;
  } catch {
    return pageDeviceId;
  }
}
