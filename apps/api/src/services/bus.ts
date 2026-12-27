import { EventEmitter } from 'node:events';

export interface OrderEvent { order_id: string; status: string; at: number }
export const orderBus = new EventEmitter();
orderBus.setMaxListeners(0);
export const publishOrderEvent = (e: OrderEvent) => orderBus.emit(`order:${e.order_id}`, e);
