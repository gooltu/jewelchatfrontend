import { Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  MarkdownMessage,
  markdownToPlainText,
  type MarkdownMessageContent,
  type MarkdownTone,
} from '@components/design-system';
import { aiPreviewText } from '../../../utils/aiPreview';

/**
 * How Jewel AI answers are shown everywhere: as Markdown (the models answer
 * in it), through the design system's MarkdownMessage. This file only wires
 * the app's side: links open in the browser, code blocks copy to the
 * clipboard, and copies/previews use plain text.
 */

/** Only web and mail links open; anything else an answer writes is inert. */
const OPENABLE = /^(https?:\/\/|mailto:)/i;

export function openAnswerLink(url: string): void {
  if (!OPENABLE.test(url)) return;
  Linking.openURL(url).catch(() => undefined);
}

export function copyAnswerCode(code: string): void {
  void Clipboard.setStringAsync(code);
}

/** A MessageBubble body for an answer (streaming or finished). */
export function aiAnswerContent(text: string, opts: { selectable?: boolean } = {}): MarkdownMessageContent {
  return { kind: 'markdown', text, onLinkPress: openAnswerLink, onCopyCode: copyAnswerCode, selectable: opts.selectable };
}

/** The answer as plain text, for Copy and for pasting into a chat. */
export function aiAnswerPlainText(text: string): string {
  return markdownToPlainText(text);
}

/** One line of plain text, for a chat-list snippet. */
export function aiAnswerPreview(text: string): string {
  return aiPreviewText(text);
}

/** An answer outside a bubble (sheets, cards). */
export function AiAnswerText({
  text,
  tone = 'surface',
  selectable = true,
  testID,
}: {
  text: string;
  tone?: MarkdownTone;
  selectable?: boolean;
  testID?: string;
}) {
  return (
    <MarkdownMessage
      testID={testID}
      text={text}
      tone={tone}
      selectable={selectable}
      onLinkPress={openAnswerLink}
      onCopyCode={copyAnswerCode}
    />
  );
}
