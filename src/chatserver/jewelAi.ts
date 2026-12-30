import type { StropheBuilder } from 'react-native-strophe';
import { firstChildByTagNameNs } from './xmlHelpers';
import { isDocPrefix, parseDocument, serializeDocument, sharedDocument } from '../utils/aiDocument';

/**
 * Marks a 1:1 or group message as a Jewel AI answer:
 *
 *   <jewelai xmlns="urn:jewelchat:ai" model="llama"/>
 *
 * The asker's app makes the answer (services/aiService.askInChat) and posts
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

/**
 * A Jewel AI document sent into a chat (AiChatScreen / AiDocumentScreen
 * "Send to chat", through chatService.forwardTexts):
 *
 *   <aidoc xmlns="urn:jewelchat:ai" prefix="uploads/aidocs/7/<uuid>/"
 *          kind="report" title="…" size="short" status="done" sections="3" charts="1"/>
 *
 * The message also carries `<jewelai/>` and a body of "📄 <title>", so older
 * apps show that line. A receiver stores the document (as AiDocument JSON) in
 * `ChatMessage.AI_DOCUMENT` and draws the card; opening it asks the server
 * for a signed URL with the prefix (any signed-in user may, like chat media).
 */
export function withAiDocElement(builder: StropheBuilder, documentJson: string): StropheBuilder {
  const doc = parseDocument(documentJson);
  if (!doc?.prefix) return builder;
  const attrs: Record<string, string> = {
    xmlns: JEWEL_AI_NS,
    prefix: doc.prefix,
    kind: doc.kind,
    title: doc.title,
    size: doc.size,
    status: doc.status === 'partial' ? 'partial' : 'done',
  };
  if (doc.sections != null) attrs.sections = String(doc.sections);
  if (doc.charts != null) attrs.charts = String(doc.charts);
  return builder.up().c('aidoc', attrs);
}

/** The `<aidoc/>` child as AiDocument JSON, or null when there is none or its prefix isn't a document's. */
export function readAiDocument(message: Element): string | null {
  const el = firstChildByTagNameNs(message, 'aidoc', JEWEL_AI_NS);
  if (!el) return null;
  const prefix = el.getAttribute('prefix');
  if (!isDocPrefix(prefix)) return null;
  const doc = parseDocument(
    JSON.stringify({
      prefix,
      kind: el.getAttribute('kind'),
      title: el.getAttribute('title'),
      size: el.getAttribute('size'),
      status: el.getAttribute('status') === 'partial' ? 'partial' : 'done',
      sections: el.getAttribute('sections'),
      charts: el.getAttribute('charts'),
    }),
  );
  return doc ? serializeDocument(sharedDocument(doc)) : null;
}
