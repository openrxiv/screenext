import { clickThroughEnabled } from './settings';

/** Two-way bind the options page checkbox to the stored setting. */
export async function bindClickThroughCheckbox(checkbox: HTMLInputElement, status: HTMLElement): Promise<() => void> {
  checkbox.checked = await clickThroughEnabled.getValue();
  checkbox.disabled = false;
  checkbox.addEventListener('change', async () => {
    await clickThroughEnabled.setValue(checkbox.checked);
    status.textContent = 'Saved.';
  });
  // Stay in sync if the setting changes elsewhere (e.g. another device via sync).
  return clickThroughEnabled.watch((value) => {
    checkbox.checked = value;
  });
}
