// Zero-Config Auto-Discovery Restaurant LAN Engine (v2.2 — EGM Audited & Hardened).
// - Owner device auto-starts the local TLS hub + signed UDP discovery responder when in restaurant mode.
// - Auto-recovers if Wi-Fi or lan_secret becomes available after cold offline start.
// - Cashier devices auto-discover the owner on the same Wi-Fi (matching ownerId) and auto-authenticate
//   using the store's shared lan_secret (fetched/refreshed online via get_or_create_restaurant_lan_secret).
// - Incoming table orders from cashiers accumulate sequentially for the owner to approve & print.
import { bindRestaurantLan } from './restaurant-lan-bridge';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { acceptLanEvent, type LanHub, type LanMenuItem, type LanReceipt } from './restaurant-lan-protocol';
import { RESTAURANT_QUEUE_TYPE, withPendingOps, type RestaurantOp, type RestaurantState } from './restaurant-orders';
import { addUniqueOperation, loadQueue, requestQueueSync } from './sync-queue';
import { getOwnerIdForInsert } from './supabase-store';
import { emitEvent, EVENTS } from './events';
import { isAppOffline } from '@/hooks/use-network-status';
import { supabase } from '@/integrations/supabase/client';

interface LanClient {
  directHost?: string;
  ownerId?: string;
  epoch?: string;
  connection?: { host: string; port: number; pin: string; ownerId: string; epoch: string };
  trustedConnection?: LanClient['connection'];
  cashierUserId?: string;
  awaitingCloud?: string[];
  clientId: string;
  clientToken: string;
  name: string;
  pending: RestaurantOp[];
  rejected: { opId: string; error: string }[];
  snapshot?: RestaurantState;
  menu?: LanMenuItem[];
  receipts?: Record<string, LanReceipt>;
}

interface Reply {
  error?: string;
  pendingApproval?: boolean;
  snapshot?: RestaurantState;
  menu?: LanMenuItem[];
  receipts?: Record<string, LanReceipt>;
  sequence?: number;
}

interface NativeLan {
  available(): Promise<{ version: number; credentialSupport?: boolean }>;
  deviceIdentity(): Promise<{ pin: string }>;
  read<T>(a: { ownerId: string; kind: string }): Promise<T>;
  write(a: { ownerId: string; kind: string; value: unknown }): Promise<void>;
  start(a: { ownerId: string; lanSecret?: string; credential?: string }): Promise<void>;
  stop(): Promise<void>;
  heartbeat(a: { ownerId: string }): Promise<void>;
  hostAddress(): Promise<{ host: string }>;
  diagnostics(): Promise<{ listening: boolean; udpActive: boolean; nsdActive: boolean; lastError?: string }>;
  invitation(a: { ownerId: string }): Promise<Record<string, unknown>>;
  connect(a: { ownerId: string; invitation: string; name: string }): Promise<Reply>;
  autoConnect(a: { ownerId: string; lanSecret: string; epoch: string; name: string; directHost?: string; credential?: string }): Promise<Reply>;
  exchange(a: { ownerId: string; message: { action: string; op?: RestaurantOp; awaitingCloud?: string[] } }): Promise<Reply>;
  peers(a: { ownerId: string }): Promise<{ peers: { id: string; name: string; approved: boolean }[] }>;
  approve(a: { ownerId: string; id: string; approve: boolean }): Promise<void>;
  pruneMail(a: { ownerId: string }): Promise<void>;
}

export interface IncomingTableTicket {
  id: string;
  sequenceNumber: number;
  orderId: string;
  tableId: string | null;
  tableName: string;
  cashierName: string;
  createdAt: string;
  items: { id: string; productName: string; quantity: number; notes?: string | null }[];
}

const native = registerPlugin<NativeLan>('RestaurantLan');
const empty: RestaurantState = { tables: [], orders: [], items: [] };
export const LAN_CHANGED = 'posflow:restaurant-lan-changed';
// Legacy manual APIs retain the key for compatibility; initialization no longer depends on it.
const modeKey = (o: string) => 'posflow_restaurant_lan_mode_' + o;
const secretKey = (o: string) => 'posflow_restaurant_lan_secret_' + o;
const ticketsKey = (o: string) => 'posflow_restaurant_incoming_tickets_' + o;
const ticketSeqKey = (o: string) => 'posflow_restaurant_ticket_seq_' + o;

export type LanMode = 'off' | 'host' | 'waiter';

let owner = '';
let mode: LanMode = 'off';
let epoch = '';
let cachedSecret = '';
let currentUserName = 'كاشير';
let isRestaurantActive = false;
let ownerRole = false;
let account = '';
let credentialSupport = false;
let lastCredentialAttempt = 0;
let localDevicePin = '';
let grant: { credential: string; expires: number } | null = null;
let hub: LanHub | null = null;
let client: LanClient | null = null;
let status = '';
let connectedAt = 0;
let lastDiscoverAt = 0;
let consecutiveFailures = 0;
let connectedPeersCount = 0;
let peerList: { id: string; name: string; approved: boolean }[] = [];
let waitingForApproval = false;
let tail: Promise<unknown> = Promise.resolve();

function serial<T>(job: () => Promise<T>): Promise<T> {
  const r = tail.then(job);
  tail = r.catch(() => {});
  return r;
}

const notify = (reloadOrders = true) => {
  emitEvent(LAN_CHANGED);
  if (reloadOrders) emitEvent(EVENTS.RESTAURANT_UPDATED);
};

function readTickets(o: string): IncomingTableTicket[] {
  if (!o) return [];
  try {
    const raw = localStorage.getItem(ticketsKey(o));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeTickets(o: string, list: IncomingTableTicket[]): void {
  if (!o) return;
  try {
    localStorage.setItem(ticketsKey(o), JSON.stringify(list));
  } catch (e) {
    console.warn('[RestaurantLAN] failed to persist incoming tickets:', e);
  }
}

function nextTicketSeq(o: string): number {
  try {
    const n = Number(localStorage.getItem(ticketSeqKey(o)) || '0') + 1;
    localStorage.setItem(ticketSeqKey(o), String(n));
    return n;
  } catch {
    return Date.now() % 10000;
  }
}

/** Keeps the owner's sequential incoming cashier ticket queue synchronized with adds, cancels, moves, and pays. */
function syncIncomingTicketsOnOp(o: string, snapshot: RestaurantState, op: RestaurantOp, cashierName: string | null): void {
  const list = readTickets(o);
  if (op.kind === 'item_add' && cashierName !== null) {
    const order = snapshot.orders.find((x) => x.id === op.orderId);
    if (!order || order.orderType !== 'table') return;
    const savedItem = snapshot.items.find((i) => i.id === op.id);
    const productName = savedItem?.productName ?? op.productName;
    const quantity = savedItem?.quantity ?? op.quantity;
    const tableName = snapshot.tables.find((t) => t.id === order.tableId)?.name || 'طاولة';
    const existing = list.find((t) => t.orderId === op.orderId && t.cashierName === cashierName);
    if (existing) {
      if (!existing.items.some((i) => i.id === op.id)) {
        existing.items.push({ id: op.id, productName, quantity, notes: op.notes });
      }
    } else {
      list.push({
        id: crypto.randomUUID(),
        sequenceNumber: nextTicketSeq(o),
        orderId: op.orderId,
        tableId: order.tableId,
        tableName,
        cashierName: cashierName || op.addedByName || 'كاشير',
        createdAt: op.at || new Date().toISOString(),
        items: [{ id: op.id, productName, quantity, notes: op.notes }],
      });
    }
    writeTickets(o, list);
    return;
  }

  if (list.length === 0) return;

  if (op.kind === 'item_cancel') {
    const next = list
      .map((tk) => (tk.orderId === op.orderId ? { ...tk, items: tk.items.filter((i) => i.id !== op.id) } : tk))
      .filter((tk) => tk.items.length > 0);
    writeTickets(o, next);
  } else if (op.kind === 'order_cancel' || op.kind === 'order_pay') {
    writeTickets(o, list.filter((tk) => tk.orderId !== op.id));
  } else if (op.kind === 'order_move') {
    const tableName = snapshot.tables.find((t) => t.id === op.tableId)?.name || 'طاولة';
    writeTickets(
      o,
      list.map((tk) => (tk.orderId === op.id ? { ...tk, tableId: op.tableId, tableName } : tk))
    );
  }
}

export function getIncomingTableTickets(): IncomingTableTicket[] {
  return readTickets(owner);
}

/** Removes only the printed/approved item IDs so items added mid-print are never lost. */
export async function approveIncomingTableTicket(ticketId: string, printedItemIds?: string[]): Promise<void> {
  return serial(async () => {
    if (!owner) return;
    const list = readTickets(owner);
    const idSet = printedItemIds ? new Set(printedItemIds) : null;
    const next = list
      .map((tk) => {
        if (tk.id !== ticketId) return tk;
        if (!idSet) return { ...tk, items: [] };
        return { ...tk, items: tk.items.filter((i) => !idSet.has(i.id)) };
      })
      .filter((tk) => tk.items.length > 0);
    writeTickets(owner, next);
    notify();
  });
}

export async function ensureLanSecret(ownerId: string, forceRefresh = false): Promise<string> {
  if (!ownerId) return '';
  let local = '';
  try {
    local = localStorage.getItem(secretKey(ownerId)) || '';
  } catch {
    local = '';
  }
  if (local.length >= 32) cachedSecret = local;
  if (!forceRefresh && local.length >= 32 && isAppOffline()) return local;
  if (isAppOffline()) return local;

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('get_or_create_restaurant_lan_secret');
    if (!error && typeof data === 'string' && data.length >= 32) {
      cachedSecret = data;
      try {
        localStorage.setItem(secretKey(ownerId), data);
      } catch {
        /* ignore */
      }
      return data;
    }
  } catch (e) {
    console.warn('[RestaurantLAN] secret fetch skipped:', e);
  }
  return local;
}

async function refreshCredential(): Promise<boolean> {
  if (!credentialSupport || !owner || !account) return false;
  if (!localDevicePin) localDevicePin = (await native.deviceIdentity()).pin;
  const pin = localDevicePin;
  if (!/^[0-9a-f]{64}$/.test(pin)) return false;
  const key = `posflow_rlan_grant_${owner}_${account}_${pin}`;
  if (!grant) {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (typeof saved?.credential === 'string' && Number(saved?.expires) > Date.now() / 1000) grant = saved;
    } catch { /* invalid cache */ }
  }
  if (isAppOffline() || Date.now() - lastCredentialAttempt < 60_000) return false;
  if (grant && grant.expires > Date.now() / 1000 + (12 * 60 - 15) * 60) return false;
  lastCredentialAttempt = Date.now();
  try {
    const { data, error } = await supabase.functions.invoke<{
      credential?: string; expires?: number; owner?: string; uid?: string; role?: string;
    }>('issue-restaurant-lan-credential', { body: { pin } });
    if (error && [401, 403].includes(Number(error.context?.status))) {
      const hadGrant = !!grant;
      grant = null;
      localStorage.removeItem(key);
      return hadGrant;
    }
    if (error || !data || data.owner !== owner || data.uid !== account || data.role !== (ownerRole ? 'owner' : 'cashier')
      || typeof data.credential !== 'string' || typeof data.expires !== 'number' || data.expires <= Date.now() / 1000) return false;
    const next = { credential: data.credential, expires: data.expires };
    const changed = next.credential !== grant?.credential;
    grant = next;
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* keep memory copy */ }
    return changed;
  } catch {
    return false;
  }
}

const grantReady = () => !credentialSupport || (!!grant && grant.expires > Date.now() / 1000);
const grantUnavailable = 'بانتظار توفر الإنترنت لتجديد تصريح الشبكة الداخلية';

export const lanStatus = () => ({
  mode,
  status,
  connected: mode !== 'off' && connectedAt > 0 && Date.now() - connectedAt < 10000,
  ready: !!owner && nativeBridgeVersion > 0 && isRestaurantActive,
  directHost: client?.directHost || '',
  peersCount: connectedPeersCount,
  peers: mode === 'host' ? peerList : [],
  waitingForApproval: mode === 'waiter' && waitingForApproval,
  pending: client?.pending?.length || 0,
  rejected: client?.rejected || [],
  cloudRefused: Object.values(hub?.receipts || {}).filter((r) => r.cloud === 'refused').length,
  clientId: client?.clientId,
  received: Object.values(client?.receipts || {}).filter((r) => !r.error).length,
  synced: Object.values(client?.receipts || {}).filter((r) => r.cloud === 'synced').length,
  hub,
  clientMenu: client?.menu || [],
  incomingCount: readTickets(owner).length,
});

/** Only boolean readiness and transport state; never export a key or credential. */
export async function lanDiagnostics() {
  const transport = await native.diagnostics().catch(() => null);
  return {
    transport,
    hasStoreKey: cachedSecret.length >= 32,
    hasDeviceCredential: credentialSupport && grantReady(),
    bridgeVersion: nativeBridgeVersion,
    status,
  };
}

let nativeBridgeVersion = 0;

export async function lanAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return false;
  try {
    const { version: v, credentialSupport: supports } = await native.available();
    nativeBridgeVersion = Number(v) || 0;
    credentialSupport = v >= 4 && supports === true;
    return v === 1 || v === 2 || v === 3 || v === 4;
  } catch {
    nativeBridgeVersion = 0;
    credentialSupport = false;
    return false;
  }
}

export async function initializeLan(
  nextOwner: string,
  isOwner: boolean,
  userName?: string | null,
  restaurantMode = true,
  initialSnapshot?: RestaurantState,
  initialMenu?: LanMenuItem[],
  accountId = ''
): Promise<void> {
  return serial(async () => {
    currentUserName = (userName || '').trim() || (isOwner ? 'المالك' : 'كاشير');
    isRestaurantActive = restaurantMode;
    ownerRole = isOwner;
    if (!restaurantMode) {
      if (mode === 'host') await native.stop().catch(() => {});
      mode = 'off';
      owner = '';
      hub = null;
      client = null;
      cachedSecret = '';
      account = '';
      grant = null;
      lastCredentialAttempt = 0;
      connectedAt = 0;
      status = '';
      localStorage.removeItem('posflow_restaurant_main_device');
      notify();
      return;
    }
    if (nextOwner === owner && accountId === account && mode !== 'off' && (mode === 'host') === isOwner) return;
    if (mode === 'host') await native.stop().catch(() => {});
    owner = nextOwner;
    account = accountId;
    grant = null;
    lastCredentialAttempt = 0;
    cachedSecret = '';
    lastDiscoverAt = 0;
    mode = 'off';
    hub = null;
    client = null;
    connectedAt = 0;
    consecutiveFailures = 0;
    connectedPeersCount = 0;
    peerList = [];
    waitingForApproval = false;

    if (!owner || !(await lanAvailable())) {
      notify();
      return;
    }

    epoch = localStorage.getItem('hp_data_epoch_' + owner) || '';
    const [secret] = await Promise.all([ensureLanSecret(owner, true), refreshCredential().catch(() => false)]);

    if (isOwner) {
      // Owner accounts are the only devices allowed to start a hub; no local opt-in is required.
      // Never overwrite hub with an empty state if native.read failed: incoming LAN ops must not bypass reservedPay/lockedOrders.
      let hubReadFailed = false;
      const stored = await native.read<LanHub>({ ownerId: owner, kind: 'hub' }).catch(() => {
        hubReadFailed = true;
        return null;
      });
      const snap = initialSnapshot || empty;
      const menu = initialMenu || [];
      if (hubReadFailed) {
        mode = 'off';
        status = 'تعذّر قراءة سجل الشبكة المحلية؛ لم يتم تشغيل الاستقبال';
        notify();
        return;
      }
      if (stored && stored.ownerId === owner && stored.epoch === epoch) {
        hub = { ...stored, snapshot: applyTableSeats(stored.snapshot), menu: menu.length ? menu : stored.menu };
        await saveHub(hub);
      } else {
        hub = {
          ownerId: owner,
          epoch,
          hubId: crypto.randomUUID(),
          sequence: 0,
          snapshot: applyTableSeats(snap),
          menu,
          receipts: {},
          outbox: [],
          lockedOrders: [],
        };
        await saveHub(hub);
      }
      mode = 'host';
      localStorage.setItem('posflow_restaurant_main_device', '1');
      status = 'بانتظار الشبكة الداخلية لتشغيل الجهاز الرئيسي';
      // startForegroundService is asynchronous; only a real native heartbeat sets connected.
      if (secret && grantReady()) await native.start({ ownerId: owner, lanSecret: secret, credential: grant?.credential }).catch(() => {});
    } else {
      // A cashier begins discovery automatically. Existing unpublished orders must never be overwritten.
      let stored: LanClient;
      try {
        stored = await native.read<LanClient>({ ownerId: owner, kind: 'client' });
      } catch {
        status = 'تعذّر قراءة طلبات الشبكة المحلية من هذا الجهاز';
        notify();
        return;
      }
      const storedOwner = stored?.ownerId || stored?.connection?.ownerId;
      const storedEpoch = stored?.epoch ?? stored?.connection?.epoch;
      if (stored && stored.clientId && storedOwner === owner && storedEpoch === epoch
        && (!stored.cashierUserId || !account || stored.cashierUserId === account)) {
        client = { ...stored, ownerId: owner, epoch, cashierUserId: account || stored.cashierUserId, name: currentUserName };
      }
      localStorage.removeItem('posflow_restaurant_main_device');
      if (!client && (stored?.pending?.length || stored?.awaitingCloud?.length)) {
        status = 'توجد طلبات محلية محفوظة لنسخة متجر مختلفة؛ لم تُحذف أو تُرسل';
        notify();
        return;
      }
      if (!client) await saveClient(newLanClient());
      else if (account && !stored.cashierUserId) await saveClient(client);
      mode = 'waiter';
      status = 'بانتظار الاتصال بجهاز المالك…';
    }
    notify();
  });
}

async function saveHub(next: LanHub): Promise<void> {
  await native.write({ ownerId: owner, kind: 'hub', value: next });
  hub = next;
}

function newLanClient(): LanClient {
  return {
    ownerId: owner, epoch, cashierUserId: account || undefined, name: currentUserName, clientId: crypto.randomUUID(),
    clientToken: Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join(''),
    pending: [], rejected: [],
  };
}

async function saveClient(next: LanClient): Promise<void> {
  await native.write({ ownerId: owner, kind: 'client', value: next });
  client = next;
}

/** Updates only the authoritative menu on host without ever clobbering open orders/items. */
export async function refreshLanHostMenu(_snapshot: RestaurantState, menu: LanMenuItem[]): Promise<void> {
  return serial(async () => {
    if (mode !== 'host' || !hub) return;
    await saveHub({ ...hub, menu });
    notify();
  });
}

export async function startLanHost(snapshot: RestaurantState, menu: LanMenuItem[]): Promise<void> {
  return serial(async () => {
    if (!owner || !ownerRole || !(await lanAvailable())) throw new Error('تشغيل الجهاز الرئيسي يحتاج حساب المالك ونسخة أندرويد');
    const secret = await ensureLanSecret(owner, true);
    // A read failure is not an empty journal.
    const stored = await native.read<LanHub>({ ownerId: owner, kind: 'hub' });
    if (stored && stored.ownerId === owner && stored.epoch === epoch) {
      await saveHub({ ...stored, snapshot: applyTableSeats(stored.snapshot), menu });
    } else {
      await saveHub({
        ownerId: owner,
        epoch,
        hubId: crypto.randomUUID(),
        sequence: 0,
        snapshot: applyTableSeats(snapshot),
        menu,
        receipts: {},
        outbox: [],
        lockedOrders: [],
      });
    }
    await native.start({ ownerId: owner, lanSecret: secret, credential: grant?.credential });
    mode = 'host';
    localStorage.setItem(modeKey(owner), 'host');
    localStorage.setItem('posflow_restaurant_main_device', '1');
    status = 'الجهاز الرئيسي نشط تلقائياً على الواي فاي';
    notify();
  });
}

export async function startLanWaiter(directHost = ''): Promise<void> {
  return serial(async () => {
    if (!owner || ownerRole || mode === 'host' || !(await lanAvailable())) throw new Error('الربط متاح لجهاز الكاشير على أندرويد');
    if (directHost && (!/^\d{1,3}(\.\d{1,3}){3}$/.test(directHost) || directHost.split('.').some((n) => Number(n) > 255))) {
      throw new Error('أدخل عنوان الشبكة المحلي الظاهر على الجهاز الرئيسي');
    }
    if (directHost && nativeBridgeVersion < 3) throw new Error('حدّث تطبيق أندرويد لاستخدام الربط بالعنوان المباشر');
    const prior = client || await native.read<LanClient>({ ownerId: owner, kind: 'client' });
    const sameStore = (prior?.ownerId ?? prior?.connection?.ownerId) === owner && (prior?.epoch ?? prior?.connection?.epoch) === epoch
      && (!prior?.cashierUserId || !account || prior.cashierUserId === account);
    if (!sameStore && (prior?.pending?.length || prior?.awaitingCloud?.length)) throw new Error('لا يمكن استبدال الطلبات المعلقة لنسخة متجر مختلفة');
    const next: LanClient = sameStore && prior?.clientId ? prior : newLanClient();
    await saveClient({ ...next, directHost, trustedConnection: next.connection ?? next.trustedConnection, connection: undefined });
    mode = 'waiter';
    localStorage.setItem(modeKey(owner), mode);
    lastDiscoverAt = 0;
    connectedAt = 0;
    waitingForApproval = false;
    status = 'يبحث عن الجهاز الرئيسي…';
    notify();
  });
}

export async function pairLan(invitation: string, name: string): Promise<void> {
  return serial(async () => {
    if (!owner || ownerRole || !(await lanAvailable())) throw new Error('الربط متاح لجهاز الكاشير فقط على أندرويد');
    const decoded = JSON.parse(invitation);
    if (String(decoded.epoch) !== epoch) throw new Error('بيانات المتجر مختلفة. حدّث الجهازين بالإنترنت أولاً');
    const r = await native.connect({ ownerId: owner, invitation, name });
    if (r.error) throw new Error(r.error);
    client = await native.read<LanClient>({ ownerId: owner, kind: 'client' });
    mode = 'waiter';
    localStorage.setItem(modeKey(owner), mode);
    waitingForApproval = !!r.pendingApproval;
    connectedAt = !waitingForApproval && r.snapshot ? Date.now() : 0;
    status = waitingForApproval ? 'بانتظار موافقة صاحب الجهاز الرئيسي' : 'بانتظار التحقق من اتصال الجهاز الرئيسي';
    notify();
  });
}

export async function stopLan(): Promise<void> {
  return serial(async () => {
    if ((client?.pending?.length || 0) > 0) throw new Error('الطلبات لم تصل للرئيسي؛ لا يمكن فصل الربط');
    if (
      mode === 'host' &&
      hub &&
      (hub.outbox.length > 0 ||
        hub.snapshot.orders.some((o) => ['open', 'sent'].includes(o.status)) ||
        loadQueue().some((q) => q.type === RESTAURANT_QUEUE_TYPE && q.status !== 'completed'))
    ) {
      throw new Error('سدّد أو ألغِ الطلبات المفتوحة ورحّل الطابور قبل إيقاف الرئيسي');
    }
    if (mode === 'host') await native.stop();
    mode = 'off';
    connectedAt = 0;
    status = '';
    localStorage.removeItem('posflow_restaurant_main_device');
    localStorage.removeItem(modeKey(owner));
    notify();
  });
}

export const lanHostAddress = () => native.hostAddress();
export const lanInvitation = () => native.invitation({ ownerId: owner });
export const lanPeers = () => native.peers({ ownerId: owner });
export const lanApprove = (id: string, approve: boolean) => native.approve({ ownerId: owner, id, approve });

function lanOverridesCloud(): boolean {
  if (isAppOffline()) return true;
  if (mode === 'waiter') return !!client?.pending.length || !!client?.awaitingCloud?.length;
  if (mode !== 'host' || !hub) return false;
  return hub.outbox.length > 0 || loadQueue().some((q) => q.type === RESTAURANT_QUEUE_TYPE
    && !!hub?.receipts[String(q.data.opId)] && q.status !== 'completed'
    && !(q.status === 'failed' && q.retryCount >= q.maxRetries));
}

export function lanRestaurantState(): RestaurantState | null {
  if (!lanOverridesCloud()) return null;
  if (mode === 'host') return hub?.snapshot || empty;
  if (mode === 'waiter' && client?.snapshot) return withPendingOps(client.snapshot, client.pending || []);
  return null;
}

/** Shared entry for tables panel and POS order-pay marker. Table orders only on cashiers. */
export async function submitLanOp(op: RestaurantOp): Promise<'done' | 'queued' | null> {
  return serial(async () => {
    if (mode === 'off' || !lanOverridesCloud()) return null;
    if (mode === 'host' && hub) {
      // Never intercept cloud/offline delivery or takeaway orders that do not exist in LAN hub.
      const targetOrderId = op.kind === 'item_add' || op.kind === 'item_cancel' ? op.orderId : op.id;
      if (op.kind === 'order_pay' && !hub.snapshot.orders.some((o) => o.id === targetOrderId)) {
        return null;
      }
      const nextHub = acceptLanEvent(hub, op, null);
      await saveHub(nextHub);
      syncIncomingTicketsOnOp(owner, nextHub.snapshot, op, null);
      notify();
      return 'done';
    }
    if (mode === 'waiter' && client) {
      // Delivery / takeaway ops on cashier NEVER go over table LAN — let normal cloud/queue handle them
      if (op.kind === 'order_open' && op.orderType !== 'table') return null;
      if (op.kind === 'order_send') return null;
      if (['item_add', 'item_cancel', 'order_cancel', 'order_move'].includes(op.kind)) {
        const oid = op.kind === 'item_add' || op.kind === 'item_cancel' ? op.orderId : op.id;
        const knownState = withPendingOps(client.snapshot || empty, client.pending || []);
        const targetOrder = knownState.orders.find((o) => o.id === oid);
        if (targetOrder && targetOrder.orderType !== 'table') return null;
        if (!targetOrder && op.kind !== 'order_move') return null;
      }
      if (!['order_open', 'order_move', 'order_cancel', 'item_add', 'item_cancel'].includes(op.kind)) {
        throw new Error('القبض وإدارة الطاولات من جهاز المالك فقط');
      }
      if (waitingForApproval) {
        if (isAppOffline()) throw new Error('اتصال الجهاز الرئيسي لم يُصرَّح له بعد');
        return null;
      }
      if (!client.snapshot) {
        if (isAppOffline()) throw new Error('بانتظار اتصال موثّق بالجهاز الرئيسي قبل فتح طلب طاولة بلا إنترنت');
        return null; // Never paired yet and online: let Supabase handle it directly
      }
      if (client.pending.length >= 500) throw new Error('طابور الجهاز ممتلئ؛ وصّله بشبكة المالك');
      await saveClient({ ...client, pending: [...client.pending, op] });
      notify();
      setTimeout(() => { void tickLan(); }, 0);
      return 'queued';
    }
    return null;
  });
}

export async function reserveLanOrderPay(orderIds: string[]): Promise<void> {
  if (orderIds.length === 0) return;
  return serial(async () => {
    if (mode === 'waiter') throw new Error('القبض من جهاز المالك فقط');
    if (mode !== 'host' || !hub || !lanOverridesCloud()) return;
    const currentReserved = hub.reservedPay || {};
    const newIds = orderIds.filter((id) => !currentReserved[id]);
    if (newIds.length === 0) return;
    const used = Object.keys(hub.receipts).length + Object.keys(currentReserved).length;
    if (used + newIds.length > 10000) {
      throw new Error('امتلأ سجل الشبكة؛ لا يمكن بدء قبض جديد قبل التصدير والمراجعة');
    }
    const at = new Date().toISOString();
    const nextReserved = { ...currentReserved };
    for (const id of newIds) nextReserved[id] = { orderId: id, at };
    await saveHub({ ...hub, reservedPay: nextReserved });
  });
}

export async function releaseLanOrderPay(orderIds: string[]): Promise<void> {
  if (orderIds.length === 0) return;
  return serial(async () => {
    if (mode !== 'host' || !hub || !hub.reservedPay) return;
    const nextReserved = { ...hub.reservedPay };
    let changed = false;
    for (const id of orderIds) {
      if (nextReserved[id]) {
        delete nextReserved[id];
        changed = true;
      }
    }
    if (changed) await saveHub({ ...hub, reservedPay: nextReserved });
  });
}

export async function lockLanOrder(id: string, lock: boolean, expected?: RestaurantState): Promise<void> {
  return serial(async () => {
    if (mode === 'waiter') throw new Error('القبض من جهاز المالك فقط');
    if (mode === 'host' && hub && (!lock || lanOverridesCloud())) {
      if (lock && expected) {
        const lines = (state: RestaurantState) =>
          JSON.stringify(state.items.filter((i) => i.orderId === id).sort((a, b) => a.id.localeCompare(b.id)));
        if (
          lines(expected) !== lines(hub.snapshot) ||
          expected.orders.find((o) => o.id === id)?.status !== hub.snapshot.orders.find((o) => o.id === id)?.status
        ) {
          throw new Error('تغيّر الطلب من جهاز آخر؛ راجع الأصناف ثم أعد الدفع');
        }
      }
      await saveHub({
        ...hub,
        lockedOrders: lock ? [...new Set([...hub.lockedOrders, id])] : hub.lockedOrders.filter((x) => x !== id),
      });
      notify();
    }
  });
}

const OP_PRIORITY: Record<string, number> = {
  table_add: 0,
  table_rename: 1,
  order_open: 2,
  item_add: 3,
  order_move: 4,
  item_cancel: 5,
  order_cancel: 6,
};

/** Single serial background loop: auto-discovers owner for cashiers, processes incoming table orders for owner. */
export async function tickLan(): Promise<void> {
  return serial(async () => {
    if (!owner || !isRestaurantActive || mode === 'off') return;
    if ((localStorage.getItem('hp_data_epoch_' + owner) || '') !== epoch) {
      if (mode === 'host') await native.stop().catch(() => {});
      mode = 'off';
      status = 'تغيّرت بيانات المتجر؛ أعد فتح التطبيق';
      notify(false);
      return;
    }

    try {
      const changedCredential = await refreshCredential().catch(() => false);
      if (!grantReady()) {
        connectedAt = 0;
        status = grantUnavailable;
        notify(false);
        return;
      }
      if (changedCredential && mode === 'host') {
        await native.start({ ownerId: owner, lanSecret: cachedSecret, credential: grant?.credential }).catch(() => {});
      } else if (changedCredential && mode === 'waiter' && client?.connection) {
        await saveClient({ ...client, trustedConnection: client.connection, connection: undefined });
        connectedAt = 0;
        lastDiscoverAt = 0;
      }
      if (mode === 'host' && hub) {
        // If cold-started offline without lan_secret, fetch and push it once internet returns
        if (!cachedSecret && !isAppOffline()) {
          const freshSecret = await ensureLanSecret(owner, true);
          if (freshSecret) {
            await native.start({ ownerId: owner, lanSecret: freshSecret, credential: grant?.credential }).catch(() => {});
          }
        }

        try {
          await native.heartbeat({ ownerId: owner });
        } catch {
          const secret = cachedSecret || (await ensureLanSecret(owner));
          if (!secret) throw new Error('بانتظار تفعيل مفتاح الشبكة المحلية');
          await native.start({ ownerId: owner, lanSecret: secret, credential: grant?.credential });
          await native.heartbeat({ ownerId: owner });
        }

        const { peers } = await native.peers({ ownerId: owner });
        peerList = peers;
        connectedPeersCount = peers.filter((p) => p.approved).length;
        const mail = await native.read<Record<string, { op: RestaurantOp; clientId: string }>>({
          ownerId: owner,
          kind: 'mail',
        });

        // Sort mail chronologically (with order_open prioritized before item_add) to prevent out-of-order rejection
        const entries = Object.values(mail).sort((a, b) => {
          const ta = Date.parse(a.op.at || '') || 0;
          const tb = Date.parse(b.op.at || '') || 0;
          if (ta !== tb) return ta - tb;
          return (OP_PRIORITY[a.op.kind] ?? 9) - (OP_PRIORITY[b.op.kind] ?? 9);
        });

        for (const { op, clientId } of entries) {
          if (hub.receipts[op.opId]) continue;
          const peer = peers.find((p) => p.id === clientId && p.approved);
          try {
            if (!peer) throw new Error('جهاز غير مصرح');
            const nextHub = acceptLanEvent(hub, op, peer.name || 'كاشير');
            await saveHub(nextHub);
            syncIncomingTicketsOnOp(owner, nextHub.snapshot, op, peer.name || 'كاشير');
          } catch (e) {
            await saveHub({
              ...hub,
              receipts: {
                ...hub.receipts,
                [op.opId]: { sequence: hub.sequence, error: String((e as Error).message), cloud: 'refused' },
              },
            });
          }
        }
        await native.pruneMail({ ownerId: owner });

        while (hub.outbox.length) {
          const op = hub.outbox[0];
          const q = addUniqueOperation('restaurant_op', { ...op }, `restaurant:${op.opId}`);
          if (!loadQueue().some((saved) => saved.id === q.id)) throw new Error('تعذّر حفظ طابور السحابة');
          await saveHub({
            ...hub,
            outbox: hub.outbox.slice(1),
            receipts: { ...hub.receipts, [op.opId]: { ...hub.receipts[op.opId], cloud: 'queued' } },
          });
        }

        const queued = loadQueue();
        let changed = false;
        const receipts = { ...hub.receipts };
        for (const q of queued) {
          if (q.type === 'restaurant_op') {
            const id = String(q.data.opId);
            if (!receipts[id]) continue;
            const state =
              q.status === 'completed'
                ? 'synced'
                : q.status === 'failed' && q.retryCount >= q.maxRetries
                  ? 'refused'
                  : 'queued';
            if (receipts[id].cloud !== state && !['synced', 'refused'].includes(receipts[id].cloud)) {
              receipts[id] = { ...receipts[id], cloud: state };
              changed = true;
            }
          }
        }
        if (changed) await saveHub({ ...hub, receipts });
        if (!isAppOffline() && queued.some((q) => q.type === 'restaurant_op' && ['pending', 'processing'].includes(q.status))) {
          requestQueueSync();
        }
        connectedAt = Date.now();
        status = connectedPeersCount > 0 ? `رئيسي نشط (${connectedPeersCount} كاشير)` : 'رئيسي نشط على الواي فاي';
      } else if (mode === 'waiter' && client) {
        if (!client.connection) {
          if (nativeBridgeVersion > 0 && nativeBridgeVersion < 2) {
            status = 'يلزم تحديث APK للربط التلقائي؛ استخدم الاقتران اليدوي من جهاز المالك';
            notify(false);
            return;
          }
          if (Date.now() - lastDiscoverAt < 4000) return;
          lastDiscoverAt = Date.now();
          const secret = cachedSecret || (await ensureLanSecret(owner, true));
          if (!secret) {
            status = 'سجّل الدخول بالإنترنت مرة واحدة لتفعيل الربط التلقائي';
            notify(false);
            return;
          }
          const r = await native.autoConnect({ ownerId: owner, lanSecret: secret, epoch, name: currentUserName, directHost: client.directHost, credential: grant?.credential });
          if (r.error) throw new Error(r.error);
          const loaded = await native.read<LanClient>({ ownerId: owner, kind: 'client' });
          await saveClient({
            ...loaded,
            directHost: client.directHost,
            ownerId: owner,
            epoch,
            cashierUserId: account || client.cashierUserId,
            awaitingCloud: client.awaitingCloud,
            snapshot: r.snapshot ?? loaded.snapshot,
            menu: r.menu ?? loaded.menu,
            receipts: r.receipts ?? loaded.receipts,
          });
          consecutiveFailures = 0;
          waitingForApproval = !!r.pendingApproval;
          connectedAt = !waitingForApproval && r.snapshot ? Date.now() : 0;
          status = waitingForApproval ? 'بانتظار موافقة صاحب الجهاز الرئيسي'
            : connectedAt ? 'متصل بالجهاز الرئيسي على الشبكة الداخلية' : 'بانتظار التحقق من اتصال الجهاز الرئيسي';
          notify(false);
          return;
        }

        try {
          const first = client.pending[0];
          const r = await native.exchange({
            ownerId: owner,
            message: { action: 'poll', ...(first ? { op: first } : {}), awaitingCloud: client.awaitingCloud?.slice(0, 32) },
          });
          if (r.error) throw new Error(r.error);
          if (!r.pendingApproval && !r.snapshot) throw new Error('لم يصل تأكيد من الجهاز الرئيسي');
          if (r.pendingApproval) {
            waitingForApproval = true;
            connectedAt = 0;
            status = 'بانتظار موافقة صاحب الجهاز الرئيسي';
            notify(false);
            return;
          }
          waitingForApproval = false;
          const receipt = first ? r.receipts?.[first.opId] : null;
          const awaitingCloud = new Set(client.awaitingCloud || []);
          if (receipt && first && !receipt.error && !['synced', 'refused'].includes(receipt.cloud)) awaitingCloud.add(first.opId);
          for (const id of awaitingCloud) {
            const ack = r.receipts?.[id];
            if (ack && (ack.error || ['synced', 'refused'].includes(ack.cloud))) awaitingCloud.delete(id);
          }
          const rejected = [...client.rejected];
          for (const [id, result] of Object.entries(r.receipts || {})) {
            if (result.error && !rejected.some((x) => x.opId === id)) rejected.push({ opId: id, error: result.error });
          }
          await saveClient({
            ...client,
            ownerId: owner,
            epoch,
            snapshot: r.snapshot,
            menu: r.menu,
            receipts: r.receipts,
            pending: receipt ? client.pending.slice(1) : client.pending,
            awaitingCloud: [...awaitingCloud],
            rejected,
          });
          consecutiveFailures = 0;
          connectedAt = Date.now();
          status = receipt?.error
            ? `طلب مرفوض: ${receipt.error}`
            : client.pending.length
              ? `إرسال ${client.pending.length} طلب للمالك…`
              : 'متصل بالجهاز الرئيسي على الشبكة الداخلية';
        } catch (ex) {
          connectedAt = 0;
          consecutiveFailures++;
          if (consecutiveFailures >= 3) {
            client = { ...client, trustedConnection: client.connection ?? client.trustedConnection, connection: undefined };
            consecutiveFailures = 0;
          }
          status = `جاري إعادة الاتصال بالمالك… (${(ex as Error).message || 'انقطع الاتصال'})`;
        }
      }
    } catch (e) {
      connectedAt = 0;
      status = (e as Error).message || 'بانتظار الواي فاي';
    }
    notify(false);
  });
}

const seatKey = (id: string) => 'posflow_restaurant_table_seats_' + id;

export function readRestaurantTableSeats(id: string): number | undefined {
  try {
    const n = Number(localStorage.getItem(seatKey(id)));
    return Number.isInteger(n) && n >= 1 && n <= 12 ? n : undefined;
  } catch { return undefined; }
}

function applyTableSeats(state: RestaurantState): RestaurantState {
  return { ...state, tables: state.tables.map((t) => ({ ...t, seats: readRestaurantTableSeats(t.id) ?? t.seats })) };
}

export async function saveRestaurantTableSeats(id: string, seats: number): Promise<void> {
  return serial(async () => {
    if (!Number.isInteger(seats) || seats < 1 || seats > 12) throw new Error('عدد الكراسي يجب أن يكون بين 1 و12');
    if (mode === 'host' && hub && hub.snapshot.tables.some((t) => t.id === id)) {
      const next = { ...hub.snapshot, tables: hub.snapshot.tables.map((t) => t.id === id ? { ...t, seats } : t) };
      await saveHub({ ...hub, snapshot: next });
    }
    localStorage.setItem(seatKey(id), String(seats));
    notify();
  });
}

export const isLanWaiter = () => mode === 'waiter';
export async function currentLanOwner(): Promise<string> {
  return (await getOwnerIdForInsert()) || '';
}

/**
 * Safely merges authoritative cloud state with any unsynced local LAN/queue ops using withPendingOps.
 * Prevents resurrection of paid/cancelled orders, preserves local edits, and drops orders closed on other devices.
 */
export async function mergeServerStateIntoLanHost(server: RestaurantState): Promise<RestaurantState | null> {
  return serial(async () => {
    if (mode !== 'host' || !hub) return null;
    const queuedOps = loadQueue()
      .filter((q) => q.type === RESTAURANT_QUEUE_TYPE && q.status !== 'completed' && !(q.status === 'failed' && q.retryCount >= q.maxRetries))
      .map((q) => q.data as unknown as RestaurantOp);
    const unsyncedById = new Map<string, RestaurantOp>();
    for (const op of [...queuedOps, ...hub.outbox]) {
      unsyncedById.set(op.opId, op);
    }
    const nextSnapshot = applyTableSeats(withPendingOps(server, [...unsyncedById.values()]));
    await saveHub({ ...hub, snapshot: nextSnapshot });
    return nextSnapshot;
  });
}

bindRestaurantLan({
  state: lanRestaurantState,
  submit: submitLanOp,
  waiter: isLanWaiter,
  mergeServer: mergeServerStateIntoLanHost,
  reservePay: reserveLanOrderPay,
  releasePay: releaseLanOrderPay,
  outcome: (opId, error) => {
    void serial(async () => {
      if (mode === 'host' && hub?.receipts[opId]) {
        await saveHub({
          ...hub,
          receipts: {
            ...hub.receipts,
            [opId]: { ...hub.receipts[opId], cloud: error ? 'refused' : 'synced', ...(error ? { error } : {}) },
          },
        });
        notify();
      }
    }).catch((e) => console.error('[RestaurantLAN] cloud receipt failed', e));
  },
});
