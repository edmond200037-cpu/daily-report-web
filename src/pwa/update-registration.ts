type UpdateServiceWorkers = Pick<ServiceWorkerContainer, 'controller' | 'addEventListener' | 'getRegistration'>;

/**
 * Workbox's controlling.isUpdate is fixed at registration time. A tab which
 * installed its first worker can still receive another worker before reloading.
 * Follow the native controller instead, and only reload when the specific
 * worker this tab asked to activate actually takes control.
 */
export function trackRequestedPwaUpdate(serviceWorkers: UpdateServiceWorkers, onApplied: () => void): () => Promise<void> {
  let requested: ServiceWorker | undefined;
  serviceWorkers.addEventListener('controllerchange', () => {
    if (!requested || serviceWorkers.controller !== requested) return;
    requested = undefined;
    onApplied();
  });

  return async () => {
    const worker = (await serviceWorkers.getRegistration())?.waiting;
    if (!worker) throw new Error('目前沒有等待套用的新版。');
    requested = worker;
    try {
      worker.postMessage({ type: 'SKIP_WAITING' });
    } catch (error) {
      if (requested === worker) requested = undefined;
      throw error;
    }
  };
}
