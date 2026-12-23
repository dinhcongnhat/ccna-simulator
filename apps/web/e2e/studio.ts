import type { Page } from '@playwright/test';

/** The Data Center keeps its panels closed until they are asked for. These open them, and leave an open one alone. */
const show = (panel: string, button: string) => async (page: Page) => {
  await page.getByTestId('datacenter-studio').waitFor();
  if (!(await page.locator(panel).isVisible())) await page.getByTestId(button).click();
  await page.locator(panel).waitFor();
};
export const openDock = show('.dc-dock', 'rail-cli');
export const openCatalog = show('.dc-catalog', 'rail-devices');
export const openDetails = show('.studio-inspector', 'rail-details');
export const openTools = show('.dc-more-popover', 'dc-more-btn');
