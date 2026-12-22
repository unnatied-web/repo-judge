class LRUNode<K, V> {
  key: K;
  value: V;
  prev: LRUNode<K, V> | null = null;
  next: LRUNode<K, V> | null = null;

  constructor(key: K, value: V) {
    this.key = key;
    this.value = value;
  }
}

export class LRUCache<K, V> {
  private readonly capacity: number;
  private readonly map: Map<K, LRUNode<K, V>> = new Map();
  private readonly head: LRUNode<K, V>;
  private readonly tail: LRUNode<K, V>;

  constructor(capacity = 50) {
    if (capacity < 1) {
      throw new Error('LRU cache capacity must be at least 1');
    }
    this.capacity = capacity;
    this.head = new LRUNode<K, V>(undefined as K, undefined as V);
    this.tail = new LRUNode<K, V>(undefined as K, undefined as V);
    this.head.next = this.tail;
    this.tail.prev = this.head;
  }

  get size(): number {
    return this.map.size;
  }

  get(key: K): V | undefined {
    const node = this.map.get(key);
    if (!node) return undefined;

    this.removeNode(node);
    this.insertAfterHead(node);
    return node.value;
  }

  set(key: K, value: V): void {
    const existing = this.map.get(key);
    if (existing) {
      existing.value = value;
      this.removeNode(existing);
      this.insertAfterHead(existing);
      return;
    }

    const newNode = new LRUNode(key, value);
    this.map.set(key, newNode);
    this.insertAfterHead(newNode);

    if (this.map.size > this.capacity) {
      const lru = this.tail.prev;
      if (lru && lru !== this.head) {
        this.removeNode(lru);
        this.map.delete(lru.key);
      }
    }
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  clear(): void {
    this.map.clear();
    this.head.next = this.tail;
    this.tail.prev = this.head;
  }

  private removeNode(node: LRUNode<K, V>): void {
    const prev = node.prev;
    const next = node.next;
    if (prev) prev.next = next;
    if (next) next.prev = prev;
    node.prev = null;
    node.next = null;
  }

  private insertAfterHead(node: LRUNode<K, V>): void {
    const first = this.head.next;
    node.prev = this.head;
    node.next = first;
    if (first) first.prev = node;
    this.head.next = node;
  }
}

const globalForCache = globalThis as typeof globalThis & {
  __repoJudgeCache?: LRUCache<string, unknown>;
};

export function getSharedAuditCache<T>(capacity = 50): LRUCache<string, T> {
  if (!globalForCache.__repoJudgeCache) {
    globalForCache.__repoJudgeCache = new LRUCache<string, unknown>(capacity);
  }
  return globalForCache.__repoJudgeCache as LRUCache<string, T>;
}
