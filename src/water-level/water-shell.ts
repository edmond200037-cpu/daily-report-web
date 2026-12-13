import { createElement } from 'react';
import { loadActiveSharedScope } from '../sync/context';
import { appState, app, waterEditors, type WaterController } from '../app/state';
import { refreshDailySyncStatus } from '../app/sync-runtime';
import { mountContent } from '../app/react-content';
import { WaterPage } from '../app/react-water';
import { WaterLevelController } from './controller.js';

export async function mountWater(isCurrent: () => boolean): Promise<void> {
  const scope = await loadActiveSharedScope();
  if (!isCurrent()) return;
  const key = scope ? `${scope.userId}:${scope.siteId}` : 'local';
  let controller = waterEditors.get(key);
  if (!controller) {
    controller = new WaterLevelController(app, () => { void refreshDailySyncStatus(); }) as WaterController;
    await controller.initialize();
    waterEditors.set(key, controller);
  } else { controller.root = app; await controller.refresh(); }
  if (!isCurrent()) return;
  appState.water = controller;
  mountContent(createElement(WaterPage));
}
