import { EventEmitter } from 'node:events';
import type { ServerEvent } from '../../shared/types.ts';

// In-process event bus. The HTTP layer forwards these to browsers over SSE.
const bus = new EventEmitter();
bus.setMaxListeners(100);

export function emit(event: ServerEvent): void {
  bus.emit('event', event);
}

export function subscribe(listener: (event: ServerEvent) => void): () => void {
  bus.on('event', listener);
  return () => bus.off('event', listener);
}
