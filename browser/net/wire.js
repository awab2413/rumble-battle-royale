// Shared by browser clients and the optional same-origin WebSocket server.
export const SOCKET_PATH = "/rooms/v1";
export const isKey = value => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
export const MAX_STATE = 64 * 1024;
export const MAX_FRAME = 384 * 1024;
export const MAX_SIGNAL = 24 * 1024;
export const MAX_MASK = 0x1fff;
export const SEATS = [1, 2, 3];
// A targeted binary frame starts with the number of recipients, followed by
// their socket IDs in ASCII and one JPEG. Ordinary JPEGs start with 0xff.
export const SOCKET_ID_LENGTH = 24;
export const isSocketID = id => typeof id === "string" && id.length === SOCKET_ID_LENGTH && /^[a-f0-9]+$/.test(id);

export function validMenu(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) return false;
  const keys = Object.keys(event);
  if (!keys.includes("kind")) return false;
  if (event.kind === "layout") {
    return keys.length === 2 && keys.includes("tall") && typeof event.tall === "boolean";
  }
  if (event.kind === "search") {
    return keys.length === 2 && keys.includes("value") && typeof event.value === "string" && event.value.length <= 24;
  }
  if (event.kind === "searchKey") {
    return keys.length === 2 && keys.includes("key") && ["Enter", "ArrowUp", "ArrowDown"].includes(event.key);
  }
  return ["tap", "hover", "page"].includes(event.kind) &&
    keys.includes("x") && Number.isInteger(event.x) && event.x >= 0 && event.x < 640 &&
    keys.includes("y") && Number.isInteger(event.y) && event.y >= 0 && event.y < 480 &&
    (keys.length === 3 || (keys.length === 4 && keys.includes("dir") && (event.dir === -1 || event.dir === 1)));
}

export function parse(text) {
  try {
    const data = JSON.parse(text);
    if (data && typeof data === "object" && typeof data.t === "string") return data;
  } catch { /* Malformed input isn't a room message. */ }
  return null;
}
