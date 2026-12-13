import { describe, expect, it, vi } from 'vitest';
import { trackRequestedPwaUpdate } from '../../src/pwa/update-registration';

function setup() {
  const fakeWorker = () => ({ postMessage: vi.fn() } as unknown as ServiceWorker);
  const initial = fakeWorker(), replacement = fakeWorker(), external = fakeWorker();
  const registration = { waiting: null as ServiceWorker | null };
  const navigatorWorkers = Object.assign(new EventTarget(), {
    controller: null as ServiceWorker | null,
    getRegistration: vi.fn(async () => registration as ServiceWorkerRegistration),
  });
  const control = (worker: ServiceWorker | null) => {
    navigatorWorkers.controller = worker;
    navigatorWorkers.dispatchEvent(new Event('controllerchange'));
  };
  const applied = vi.fn();
  const apply = trackRequestedPwaUpdate(navigatorWorkers, applied);
  return { initial, replacement, external, registration, control, applied, apply };
}

describe('PWA 手動套用依據實際控制者', () => {
  it('首次安裝，以及未核准的其他分頁更新，都不自動重載', () => {
    const h = setup();
    h.control(h.initial);
    h.control(null);
    h.control(h.external);
    expect(h.applied).not.toHaveBeenCalled();
  });

  it('在首次安裝的同一頁接受更新，只有被要求的 worker 成為控制者才完成', async () => {
    const h = setup();
    h.control(h.initial);
    h.registration.waiting = h.replacement;
    await h.apply();
    expect(h.replacement.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' });
    h.control(h.external);
    expect(h.applied).not.toHaveBeenCalled();
    h.control(h.replacement);
    h.control(h.replacement);
    expect(h.applied).toHaveBeenCalledOnce();
  });

  it('候選 worker 已不在等待時回報失敗，不把其他 worker 當成成功', async () => {
    const h = setup();
    await expect(h.apply()).rejects.toThrow('目前沒有等待套用的新版。');
    h.control(h.external);
    expect(h.applied).not.toHaveBeenCalled();
  });

  it('候選 worker 無法接收訊息，解除該次監聽，重試仍可完成', async () => {
    const h = setup();
    h.registration.waiting = h.replacement;
    vi.mocked(h.replacement.postMessage).mockImplementationOnce(() => { throw new Error('worker gone'); });
    await expect(h.apply()).rejects.toThrow('worker gone');
    h.control(h.replacement);
    expect(h.applied).not.toHaveBeenCalled();
    h.registration.waiting = h.external;
    await h.apply();
    h.control(h.external);
    expect(h.applied).toHaveBeenCalledOnce();
  });
});
