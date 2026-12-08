import { sendToBackground, type Send } from './messages';
import { clickThroughEnabled, signedInAt } from './settings';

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

export interface AccountElements {
  /** "Signed in to Screening" / "Not signed in". */
  status: HTMLElement;
  signIn: HTMLButtonElement;
  signOut: HTMLButtonElement;
  /** Feedback after an action, e.g. a sign-in that didn't complete. */
  message: HTMLElement;
}

/** Bind the options page's Screening account section. Tokens never reach this page: only yes/no answers. */
export async function bindAccount(
  { status, signIn, signOut, message }: AccountElements,
  send: Send = sendToBackground,
): Promise<() => void> {
  const refresh = async () => {
    let signedIn = false;
    try {
      signedIn = (await send({ type: 'screenext:authStatus' })).signedIn;
    } catch {
      // Background unavailable: show signed out.
    }
    status.textContent = signedIn ? 'Signed in to Screening' : 'Not signed in';
    signIn.hidden = signedIn;
    signOut.hidden = !signedIn;
    signIn.disabled = false;
    signOut.disabled = false;
  };

  signIn.addEventListener('click', async () => {
    signIn.disabled = true;
    message.textContent = '';
    const { ok } = await send({ type: 'screenext:signIn' }).catch(() => ({ ok: false }));
    if (!ok) message.textContent = "Sign-in didn't complete. You need a Screening account with the API Screener role.";
    await refresh();
  });

  signOut.addEventListener('click', async () => {
    signOut.disabled = true;
    message.textContent = '';
    await send({ type: 'screenext:signOut' }).catch(() => undefined);
    await refresh();
  });

  await refresh();
  // Stay in step with sign-ins and sign-outs from widgets or other windows.
  return signedInAt.watch(() => void refresh());
}
