import type { StropheBuilder } from 'react-native-strophe';
import { firstChildByTagNameNs } from './xmlHelpers';

/**
 * Marks a group message as a Jewel AI answer:
 *
 *   <jewelai xmlns="urn:jewelchat:ai" model="llama"/>
 *
 * The asker's app makes the answer (services/aiService.askInGroup) and posts
 * it with this child. MUC Light keeps a groupchat message's children (not its
 * attributes, see MESSAGE_META_NS), so every member and MAM copy carries it.
 * A receiver stores the model in `ChatMessage.AI_MODEL`, attaches **no
 * jewel**, and draws a Jewel AI bubble. Older apps ignore the element and
 * show a plain text from the asker.
 *
 * A Jewel AI answer forwarded from an AI chat (chatService.forwardTexts), in
 * a 1:1 chat or a group, carries it too, with `forwarded="1"`: it draws rich
 * (Markdown) but as the forwarder's own message.
 */
export const JEWEL_AI_NS = 'urn:jewelchat:ai';

const MODEL_KEY = /^[a-z0-9_-]{1,32}$/;

export function withJewelAiElement(builder: StropheBuilder, model: string): StropheBuilder {
  return builder.up().c('jewelai', { xmlns: JEWEL_AI_NS, model });
}

/**
 * The model key of a `<jewelai/>` child, `'auto'` when it has none or an
 * odd one, or null when the message isn't a Jewel AI answer.
 */
export function readJewelAiModel(message: Element): string | null {
  const el = firstChildByTagNameNs(message, 'jewelai', JEWEL_AI_NS);
  if (!el) return null;
  const model = el.getAttribute('model') ?? '';
  return MODEL_KEY.test(model) ? model : 'auto';
}
