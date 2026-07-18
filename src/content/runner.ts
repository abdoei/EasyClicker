import browser from 'webextension-polyfill';
import { state } from './state';
import { matchPatternToRegExp } from '../utils';
import { ClickItem, StorageData } from '../types';

let feedbackStyleInjected = false;

function ensureFeedbackStyles(): void {
  if (feedbackStyleInjected) return;
  feedbackStyleInjected = true;
  const style = document.createElement('style');
  style.id = 'ec-click-feedback-styles';
  style.textContent = `
    @keyframes ec-click-ring {
      0% {
        transform: translate(-50%, -50%) scale(0.5);
        opacity: 1;
        border-width: 4px;
      }
      100% {
        transform: translate(-50%, -50%) scale(1.6);
        opacity: 0;
        border-width: 1px;
      }
    }
    @keyframes ec-click-glow {
      0% {
        opacity: 0.6;
        box-shadow: 0 0 8px 2px rgba(59, 130, 246, 0.7);
      }
      100% {
        opacity: 0;
        box-shadow: 0 0 0 0 transparent;
      }
    }
    @keyframes ec-click-flash {
      0% {
        opacity: 1;
      }
      100% {
        opacity: 0;
      }
    }
  `;
  document.head.appendChild(style);
}

function showClickFeedback(el: HTMLElement): void {
  ensureFeedbackStyles();
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const maxDim = Math.max(rect.width, rect.height);
  const ringSize = Math.max(maxDim / 8, 8);

  const ring = document.createElement('div');
  Object.assign(ring.style, {
    position: 'fixed',
    left: cx + 'px',
    top: cy + 'px',
    width: ringSize + 'px',
    height: ringSize + 'px',
    borderRadius: '50%',
    border: '4px solid #3b82f6',
    pointerEvents: 'none',
    zIndex: '2147483646',
    animation: 'ec-click-ring 0.5s ease-out forwards',
  });
  document.body.appendChild(ring);
  setTimeout(() => ring.remove(), 500);

  const glow = document.createElement('div');
  Object.assign(glow.style, {
    position: 'fixed',
    left: rect.left + 'px',
    top: rect.top + 'px',
    width: rect.width + 'px',
    height: rect.height + 'px',
    borderRadius: '4px',
    pointerEvents: 'none',
    zIndex: '2147483646',
    animation: 'ec-click-glow 0.5s ease-out forwards',
  });
  document.body.appendChild(glow);
  setTimeout(() => glow.remove(), 500);
}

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

export function clickElement(item: ClickItem, showFeedback = false): void {
  const finalSelector = item.type === 'any' ? item.selector : item.type + (item.selector || '');
  if (!finalSelector) return;

  let elements;
  try {
    elements = Array.from(document.querySelectorAll(finalSelector));
  } catch (_e) {
    return;
  }

  if (item.targetText) {
    const searchTarget = item.targetText.toLowerCase().trim().replace(/\s+/g, ' ');
    elements = elements.filter((el) => {
      const innerText = ((el as HTMLElement).innerText || '').toLowerCase().replace(/\s+/g, ' ');
      const textContent = (el.textContent || '').toLowerCase().replace(/\s+/g, ' ');
      return innerText.includes(searchTarget) || textContent.includes(searchTarget);
    });
  }

  if (elements.length === 0) return;

  const matchType = item.matchType || 'first';

  const clickTarget = (el: HTMLElement) => {
    if (showFeedback) showClickFeedback(el);
    el.click();
  };

  if (matchType === 'first') {
    clickTarget(elements[0] as HTMLElement);
  } else if (matchType === 'last') {
    clickTarget(elements[elements.length - 1] as HTMLElement);
  } else if (matchType === 'all') {
    elements.forEach((el) => clickTarget(el as HTMLElement));
  } else if (matchType === 'nth') {
    const idx = (item.nthIndex !== undefined ? item.nthIndex : 1) - 1;
    if (idx >= 0 && idx < elements.length) {
      clickTarget(elements[idx] as HTMLElement);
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
    clickElement(item, state.showFeedback);
  }
}

export function startClicker() {
  stopClicker();
  state.isRunning = true;
  state.sequenceStopFlag = false;
  state.sequenceId++;
  const mySequenceId = state.sequenceId;

  browser.storage.local
    .get(['items', 'interval', 'runMode', 'showFeedback'])
    .then(async (res: Partial<StorageData>) => {
      if (mySequenceId !== state.sequenceId) return;

      const items = (res.items || []) as ClickItem[];
      const globalIntervalMs = (parseFloat(res.interval || '1') || 1) * 1000;
      const runMode = res.runMode || 'sequence';
      state.currentRunMode = runMode;
      state.showFeedback = res.showFeedback !== false;

      if (runMode === 'parallel') {
        items.forEach((item) => {
          if (item.enabled) {
            const itemIntervalMs =
              item.interval && !isNaN(parseFloat(item.interval)) ? parseFloat(item.interval) * 1000 : globalIntervalMs;

            const id = timer.setInterval(() => processItem(item), itemIntervalMs);
            state.itemIntervalIds.push(id);
          }
        });
      } else {
        while (state.isRunning && !state.sequenceStopFlag && mySequenceId === state.sequenceId) {
          let processedAny = false;
          for (let i = 0; i < items.length; i++) {
            if (!state.isRunning || state.sequenceStopFlag || mySequenceId !== state.sequenceId) break;
            const item = items[i];
            if (item.enabled && canProcessItem(item)) {
              clickElement(item, state.showFeedback);
              processedAny = true;
              const itemIntervalMs =
                item.interval && !isNaN(parseFloat(item.interval))
                  ? parseFloat(item.interval) * 1000
                  : globalIntervalMs;

              browser.storage.local.set({ activeSequenceItemId: item.id, activeSequenceItemStart: Date.now() });

              await new Promise<void>((resolve) => {
                state.currentSequenceResolve = resolve;
                state.currentSequenceTimer = timer.setTimeout(resolve, itemIntervalMs);
              });
              if (state.currentSequenceResolve) state.currentSequenceResolve = null;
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
  if (state.currentSequenceResolve) {
    state.currentSequenceResolve();
    state.currentSequenceResolve = null;
  }
  state.itemIntervalIds.forEach((id) => timer.clearInterval(id));
  state.itemIntervalIds = [];
  browser.storage.local.set({ activeSequenceItemId: null });
}
