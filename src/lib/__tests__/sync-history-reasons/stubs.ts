// Stubs for sync-history-reasons.test.ts: in-memory secure storage and a recorded event bus around the REAL sync-history.
const box = new Map<string, string>();
const k = (key: string, o?: { namespace?: string }) => `${o?.namespace || 'hp_sec'}:${key}`;
export const secureSet = (key: string, data: unknown, o?: { namespace?: string }) => { box.set(k(key, o), JSON.stringify(data)); return true; };
export const secureGet = <T,>(key: string, o?: { namespace?: string }): T | null => { const v = box.get(k(key, o)); return v ? JSON.parse(v) as T : null; };
const g = globalThis as unknown as { __events: string[] };
g.__events = [];
export const emitEvent = (name: string) => { g.__events.push(name); };
