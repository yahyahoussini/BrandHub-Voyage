// Working without the connection: the engine the API client goes through, and what the pages read of it.
import { useSyncExternalStore } from 'react';
import { offline } from '../api';
import type { OfflineSnapshot } from './engine';

export { offline };
export { itemLabel, type ItemStatus, type OfflineSnapshot, type QueueItem, type PaymentContext } from './engine';
export type { QueueKind } from './rules';

export function useOffline(): OfflineSnapshot {
  return useSyncExternalStore(offline.subscribe, offline.getSnapshot, offline.getSnapshot);
}
