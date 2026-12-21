/** The part of a socket that fan-out needs (a `ws` WebSocket fits it; tests use fakes). */
export interface FanoutTarget {
  readonly bufferedAmount: number;
  send(data: string): void;
  terminate(): void;
}

/** §7: a socket with more than 1 MB queued is dropped; the client reconnects with `since`. */
export const MAX_BUFFERED_BYTES = 1024 * 1024;
/** §11.4: send in chunks of about 1,000 sockets, yielding to the event loop between chunks. */
export const FANOUT_CHUNK_SIZE = 1000;

export interface FanoutOptions<T> {
  /** The socket of one target (the identity when targets are sockets). */
  socketOf: (target: T) => FanoutTarget;
  chunkSize?: number;
  /** Return false to skip one socket (e.g. it has already been sent this ball). */
  accept?: (target: T) => boolean;
  /** Called after a target was sent the message. */
  sent?: (target: T) => void;
  /** Called when a slow socket is dropped. */
  dropped?: (target: T) => void;
}

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Sends one already-serialized message to many sockets. The string is built once by the caller
 * and shared by every send. A slow or broken socket never delays the others.
 */
export async function fanout<T>(
  targets: Iterable<T>,
  data: string,
  { socketOf, chunkSize = FANOUT_CHUNK_SIZE, accept, sent, dropped }: FanoutOptions<T>,
): Promise<void> {
  // Copy first: sockets may join or leave while we yield between chunks.
  const list = [...targets];
  for (let start = 0; start < list.length; start += chunkSize) {
    if (start > 0) await yieldToEventLoop();
    for (const target of list.slice(start, start + chunkSize)) {
      if (accept && !accept(target)) continue;
      const socket = socketOf(target);
      if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
        socket.terminate();
        dropped?.(target);
        continue;
      }
      try {
        socket.send(data);
        sent?.(target);
      } catch {
        // A socket that throws on send is broken; drop it rather than fail everyone.
        socket.terminate();
        dropped?.(target);
      }
    }
  }
}
