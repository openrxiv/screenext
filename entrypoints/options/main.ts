import { bindClickThroughCheckbox } from '../../lib/options';

const checkbox = document.querySelector<HTMLInputElement>('#clickThrough');
const status = document.querySelector<HTMLElement>('#status');
if (checkbox && status) void bindClickThroughCheckbox(checkbox, status);
