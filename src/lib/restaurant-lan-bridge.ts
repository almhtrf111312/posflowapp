// Narrow injection point: cloud orders do not import native networking or start another queue.
import type { RestaurantOp, RestaurantState } from './restaurant-orders';
interface Bridge {
  state: () => RestaurantState | null;
  submit: (op: RestaurantOp) => Promise<'done' | 'queued' | null>;
  waiter: () => boolean;
  outcome: (opId: string, error?: string) => void;
  mergeServer?: (server: RestaurantState) => Promise<RestaurantState | null>;
  reservePay?: (orderIds: string[]) => Promise<void>;
  releasePay?: (orderIds: string[]) => Promise<void>;
}
let bridge: Bridge | null = null;
export const bindRestaurantLan = (next: Bridge) => { bridge = next; };
export const lanRestaurantState = () => bridge?.state() ?? null;
export const submitLanOp = (op: RestaurantOp) => bridge?.submit(op) ?? Promise.resolve(null);
export const isLanWaiter = () => bridge?.waiter() ?? false;
export const lanCloudOutcome = (opId: string, error?: string) => bridge?.outcome(opId, error);
export const lanMergeServerState = (server: RestaurantState) => bridge?.mergeServer?.(server) ?? Promise.resolve(null);
export const lanReserveOrderPay = (orderIds: string[]) => bridge?.reservePay?.(orderIds) ?? Promise.resolve();
export const lanReleaseOrderPay = (orderIds: string[]) => bridge?.releasePay?.(orderIds) ?? Promise.resolve();
