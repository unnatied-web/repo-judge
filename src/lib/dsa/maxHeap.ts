import type { FileComplexity } from '../types';

/**
 * Generic Binary Max-Heap (Priority Queue).
 * compare(a, b) should return > 0 when `a` has higher priority than `b`.
 */
export class MaxHeap<T> {
  private readonly data: T[] = [];
  private readonly compare: (a: T, b: T) => number;

  constructor(compare: (a: T, b: T) => number, initialItems?: T[]) {
    this.compare = compare;
    if (initialItems && initialItems.length > 0) {
      this.data = [...initialItems];
      // Floyd's bottom-up heapify builds the heap in O(N) time
      for (let i = Math.floor(this.data.length / 2) - 1; i >= 0; i--) {
        this.siftDown(i);
      }
    }
  }

  get size(): number {
    return this.data.length;
  }

  peek(): T | undefined {
    return this.data[0];
  }

  push(item: T): void {
    this.data.push(item);
    this.siftUp(this.data.length - 1);
  }

  pop(): T | undefined {
    if (this.data.length === 0) return undefined;
    const top = this.data[0];
    const last = this.data.pop()!;

    if (this.data.length > 0) {
      this.data[0] = last;
      this.siftDown(0);
    }

    return top;
  }

  private siftUp(index: number): void {
    let current = index;
    while (current > 0) {
      const parent = Math.floor((current - 1) / 2);
      if (this.compare(this.data[current], this.data[parent]) > 0) {
        this.swap(current, parent);
        current = parent;
      } else {
        break;
      }
    }
  }

  private siftDown(index: number): void {
    let current = index;
    const length = this.data.length;

    while (true) {
      const left = 2 * current + 1;
      const right = 2 * current + 2;
      let largest = current;

      if (left < length && this.compare(this.data[left], this.data[largest]) > 0) {
        largest = left;
      }
      if (right < length && this.compare(this.data[right], this.data[largest]) > 0) {
        largest = right;
      }

      if (largest !== current) {
        this.swap(current, largest);
        current = largest;
      } else {
        break;
      }
    }
  }

  private swap(i: number, j: number): void {
    const temp = this.data[i];
    this.data[i] = this.data[j];
    this.data[j] = temp;
  }
}

/**
 * Extracts the top K worst-offender files in O(N + K log N) time.
 */
export function getTopWorstFiles(
  files: FileComplexity[],
  k = 3
): FileComplexity[] {
  if (k <= 0 || files.length === 0) return [];

  const heap = new MaxHeap<FileComplexity>(
    (a, b) => a.offenderScore - b.offenderScore,
    files
  );

  const topK: FileComplexity[] = [];
  const limit = Math.min(k, heap.size);

  for (let i = 0; i < limit; i++) {
    const worst = heap.pop();
    if (worst) topK.push(worst);
  }

  return topK;
}
