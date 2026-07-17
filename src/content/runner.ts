import browser from 'webextension-polyfill';
import { state } from './state';
import { matchPatternToRegExp } from '../utils';
import { ClickItem, ClickSpacing, InstantClickTarget, StorageData } from '../types';

class WorkerTimer {
  private worker: Worker | null = null;
  private callbacks = new Map<number, () => void>();
  private counter = 0;

  constructor() {
    try {
      const blob = new Blob(
        [
          `
        let intervals = {};
        let timeouts = {};
        self.onmessage = function(e) {
          const data = e.data;
          if (data.type === 'setInterval') {
            intervals[data.id] = setInterval(() => {
              self.postMessage({ id: data.id });
            }, data.ms);
          } else if (data.type === 'clearInterval') {
            clearInterval(intervals[data.id]);
            delete intervals[data.id];
          } else if (data.type === 'setTimeout') {
            timeouts[data.id] = setTimeout(() => {
              self.postMessage({ id: data.id });
              delete timeouts[data.id];
            }, data.ms);
          } else if (data.type === 'clearTimeout') {
            clearTimeout(timeouts[data.id]);
            delete timeouts[data.id];
          }
        };
      `,
        ],
        { type: 'application/javascript' },
      );
      this.worker = new Worker(URL.createObjectURL(blob));
      this.worker.onmessage = (e) => {
        const cb = this.callbacks.get(e.data.id);
        if (cb) cb();
      };
    } catch (_e) {
      this.worker = null;
    }
  }

  setInterval(cb: () => void, ms: number): number {
    const id = ++this.counter;
    if (this.worker) {
      this.callbacks.set(id, cb);
      this.worker.postMessage({ type: 'setInterval', id, ms });
      return id;
    } else {
      return window.setInterval(cb, ms);
    }
  }

  clearInterval(id: number): void {
    if (this.worker) {
      this.callbacks.delete(id);
      this.worker.postMessage({ type: 'clearInterval', id });
    } else {
      window.clearInterval(id);
    }
  }

  setTimeout(cb: () => void, ms: number): number {
    const id = ++this.counter;
    if (this.worker) {
      this.callbacks.set(id, () => {
        this.callbacks.delete(id);
        cb();
      });
      this.worker.postMessage({ type: 'setTimeout', id, ms });
      return id;
    } else {
      return window.setTimeout(cb, ms);
    }
  }

  clearTimeout(id: number): void {
    if (this.worker) {
      this.callbacks.delete(id);
      this.worker.postMessage({ type: 'clearTimeout', id });
    } else {
      window.clearTimeout(id);
    }
  }
}

const timer = new WorkerTimer();

export function getMatchedElements(item: ClickItem): HTMLElement[] {
  const finalSelector = item.type === 'any' ? item.selector : item.type + (item.selector || '');
  if (!finalSelector) return [];

  let elements;
  try {
    elements = Array.from(document.querySelectorAll(finalSelector));
  } catch (_e) {
    return [];
  }

  if (item.targetText) {
    const searchTarget = item.targetText.toLowerCase().trim().replace(/\s+/g, ' ');
    elements = elements.filter((el) => {
      const innerText = ((el as HTMLElement).innerText || '').toLowerCase().replace(/\s+/g, ' ');
      const textContent = (el.textContent || '').toLowerCase().replace(/\s+/g, ' ');
      return innerText.includes(searchTarget) || textContent.includes(searchTarget);
    });
  }

  return elements;
}

export function clickElement(item: ClickItem): void {
  const elements = getMatchedElements(item);
  if (elements.length === 0) return;

  const matchType = item.matchType || 'first';

  if (matchType === 'first') {
    elements[0].click();
  } else if (matchType === 'last') {
    elements[elements.length - 1].click();
  } else if (matchType === 'all') {
    elements.forEach((el) => el.click());
  } else if (matchType === 'nth') {
    const idx = (item.nthIndex !== undefined ? item.nthIndex : 1) - 1;
    if (idx >= 0 && idx < elements.length) {
      elements[idx].click();
    }
  }
}

export function canProcessItem(item: ClickItem): boolean {
  if (!item.matchPattern) return true;
  try {
    const regex = matchPatternToRegExp(item.matchPattern);
    return regex.test(window.location.href);
  } catch (_e) {
    return false;
  }
}

export function processItem(item: ClickItem): void {
  if (canProcessItem(item)) {
    clickElement(item);
  }
}

function applyJitter(ms: number): number {
  return ms * (1 + (Math.random() * 0.4 - 0.2));
}

export async function clickAllElements(
  elements: HTMLElement[],
  itemIntervalMs: number,
  spacing: ClickSpacing,
  instantTarget: InstantClickTarget | undefined,
  jitter: boolean | undefined,
  shouldStop: () => boolean,
  onIntervalCreated?: (id: number, resolve: () => void) => void,
): Promise<void> {
  const count = elements.length || 1;

  switch (spacing) {
    case 'instant': {
      switch (instantTarget) {
        case 'beginning': {
          elements.forEach((el) => el.click());
          return;
        }
        case 'middle': {
          setTimeout(
            () => {
              elements.forEach((el) => el.click());
            },
            (itemIntervalMs * elements.length) / 2,
          );
          return;
        }
        case 'end': {
          setTimeout(() => {
            elements.forEach((el) => el.click());
          }, itemIntervalMs * elements.length);
          return;
        }
      }
      return;
    }
    case 'evenly': {
      const perInstanceMs = jitter ? applyJitter(itemIntervalMs / count) : itemIntervalMs / count;
      let idx = 0;
      return new Promise<void>((resolve) => {
        const id = timer.setInterval(() => {
          if (shouldStop() || idx >= elements.length) {
            timer.clearInterval(id);
            resolve();
            return;
          }
          elements[idx % elements.length].click();
          idx++;
        }, perInstanceMs);
        if (onIntervalCreated) {
          onIntervalCreated(id, resolve);
        }
      });
    }
  }
}

export function startClicker() {
  stopClicker();
  state.isRunning = true;
  state.sequenceStopFlag = false;
  state.sequenceId++;
  const mySequenceId = state.sequenceId;

  browser.storage.local
    .get(['items', 'interval', 'runMode', 'globalJitter'])
    .then(async (res: Partial<StorageData>) => {
      if (mySequenceId !== state.sequenceId) return;

      const items = (res.items || []) as ClickItem[];
      const globalIntervalMs = (parseFloat(res.interval || '1') || 1) * 1000;
      const runMode = res.runMode || 'sequence';
      const globalJitter = !!res.globalJitter;
      state.currentRunMode = runMode;

      if (runMode === 'parallel') {
        items.forEach((item) => {
          if (item.enabled) {
            const itemIntervalMs =
              item.interval && !isNaN(parseFloat(item.interval)) ? parseFloat(item.interval) * 1000 : globalIntervalMs;

            if (item.matchType === 'all') {
              const elements = getMatchedElements(item);
              if (elements.length > 0) {
                clickAllElements(
                  elements,
                  itemIntervalMs,
                  item.spacing || 'evenly',
                  item.instantTarget,
                  item.jitter ?? globalJitter,
                  () => false,
                  (id) => {
                    state.itemIntervalIds.push(id);
                  },
                );
              }
            } else {
              const id = timer.setInterval(() => processItem(item), itemIntervalMs);
              state.itemIntervalIds.push(id);
            }
          }
        });
      } else {
        while (state.isRunning && !state.sequenceStopFlag && mySequenceId === state.sequenceId) {
          let processedAny = false;
          for (let i = 0; i < items.length; i++) {
            if (!state.isRunning || state.sequenceStopFlag || mySequenceId !== state.sequenceId) break;
            const item = items[i];
            if (item.enabled && canProcessItem(item)) {
              processedAny = true;
              const itemIntervalMs =
                item.interval && !isNaN(parseFloat(item.interval))
                  ? parseFloat(item.interval) * 1000
                  : globalIntervalMs;

              browser.storage.local.set({ activeSequenceItemId: item.id, activeSequenceItemStart: Date.now() });

              if (item.matchType === 'all') {
                const elements = getMatchedElements(item);
                if (elements.length > 0) {
                  await clickAllElements(
                    elements,
                    itemIntervalMs,
                    item.spacing || 'evenly',
                    item.instantTarget,
                    item.jitter ?? globalJitter,
                    () => !state.isRunning || state.sequenceStopFlag || mySequenceId !== state.sequenceId,
                    (id, resolve) => {
                      state.currentSequenceIntervalId = id;
                      state.currentSequenceResolve = resolve;
                    },
                  );
                }
              } else {
                clickElement(item);
                await new Promise<void>((resolve) => {
                  state.currentSequenceResolve = resolve;
                  state.currentSequenceTimer = timer.setTimeout(resolve, itemIntervalMs);
                });
                if (state.currentSequenceResolve) state.currentSequenceResolve = null;
              }
            }
          }
          if (!processedAny) {
            await new Promise<void>((resolve) => {
              state.currentSequenceResolve = resolve;
              state.currentSequenceTimer = timer.setTimeout(resolve, 1000);
            });
            if (state.currentSequenceResolve) state.currentSequenceResolve = null;
          }
        }
      }
    });
}

export function stopClicker() {
  state.isRunning = false;
  state.sequenceStopFlag = true;
  state.sequenceId++;
  if (state.currentSequenceTimer) {
    timer.clearTimeout(state.currentSequenceTimer);
    state.currentSequenceTimer = null;
  }
  if (state.currentSequenceIntervalId) {
    timer.clearInterval(state.currentSequenceIntervalId);
    state.currentSequenceIntervalId = null;
  }
  if (state.currentSequenceResolve) {
    state.currentSequenceResolve();
    state.currentSequenceResolve = null;
  }
  state.itemIntervalIds.forEach((id) => timer.clearInterval(id));
  state.itemIntervalIds = [];
  browser.storage.local.set({ activeSequenceItemId: null });
}
