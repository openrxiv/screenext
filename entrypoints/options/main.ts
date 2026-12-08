import { bindAccount, bindClickThroughCheckbox } from '../../lib/options';

const checkbox = document.querySelector<HTMLInputElement>('#clickThrough');
const status = document.querySelector<HTMLElement>('#status');
if (checkbox && status) void bindClickThroughCheckbox(checkbox, status);

const accountStatus = document.querySelector<HTMLElement>('#accountStatus');
const signIn = document.querySelector<HTMLButtonElement>('#signIn');
const signOut = document.querySelector<HTMLButtonElement>('#signOut');
const accountMessage = document.querySelector<HTMLElement>('#accountMessage');
if (accountStatus && signIn && signOut && accountMessage) {
  void bindAccount({ status: accountStatus, signIn, signOut, message: accountMessage });
}
