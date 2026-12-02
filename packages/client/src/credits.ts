import { present } from '@objectle/shared';
import { creditItem } from './credit.ts';
import { loadCredits, outageMessage } from './game.ts';

const list = present(document.querySelector('#credits'), '#credits');
const message = present(document.querySelector('#message'), '#message');

try {
  list.replaceChildren(...(await loadCredits(fetch)).map(creditItem));
} catch (error) {
  message.textContent = error instanceof Error ? error.message : outageMessage;
}
