import type { Page } from 'playwright';
import { dockViews } from '../apps/desktop/src/features/evidence/dock-views';
import {
  inspectorModes,
  inspectorViews,
} from '../apps/desktop/src/features/evidence/inspector-views';

export function dockTab(page: Page, label: string) {
  return page
    .getByRole('tablist', { name: '检材工具子页' })
    .getByRole('tab', { name: label, exact: true });
}

export async function openDockTab(page: Page, label: string) {
  const expand = page.getByRole('button', { name: '展开检材工具面板', exact: true });
  if (await expand.isVisible()) await expand.click();
  const view = dockViews.find(({ tabs }) => tabs.some((tab) => tab.label === label));
  if (!view) throw new Error('未知停靠栏子页：' + label);
  const domain = page
    .getByRole('tablist', { name: '检材工具领域' })
    .getByRole('tab', { name: view.label, exact: true });
  if ((await domain.getAttribute('aria-selected')) !== 'true') await domain.click();
  const tab = dockTab(page, label);
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
}

export function inspectorTab(page: Page, label: string) {
  return page
    .getByRole('tablist', { name: '检视器子视图' })
    .getByRole('tab', { name: label, exact: true });
}

export async function openInspectorTab(page: Page, label: string) {
  const view = inspectorViews.find(({ id }) =>
    inspectorModes(id, true, true).some((item) => item.label === label),
  );
  if (!view) throw new Error('未知检视器子视图：' + label);
  const primary = page
    .getByRole('tablist', { name: '检视器视图' })
    .getByRole('tab', { name: view.label, exact: true });
  if ((await primary.getAttribute('aria-selected')) !== 'true') await primary.click();
  const tab = inspectorTab(page, label);
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
}

export function dockCategoryTab(
  page: Page,
  category: '检材检视分类' | '案件事实分类',
  label: string,
) {
  return page
    .getByRole('tablist', { name: category })
    .getByRole('tab', { name: label, exact: true });
}

export async function chooseEvidenceEntry(page: Page, entry: '打开原生检材' | '登记文件夹') {
  await page.getByRole('button', { name: '添加检材', exact: true }).click();
  await page
    .locator('#add-evidence-options')
    .getByRole('button', { name: entry, exact: true })
    .click();
}

export async function openPreviewProvenance(page: Page) {
  const provenance = page.locator('.preview-meta-bar');
  await provenance.waitFor({ state: 'visible' });
  if ((await provenance.getAttribute('open')) === null)
    await provenance.locator(':scope > summary').click();
  return provenance;
}
