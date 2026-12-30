import type { AiDocumentMessageContent, DocumentCardProps } from '@components/design-system';
import { answersUsed, isOpenable, outlineSummary } from '../../../utils/aiDocument';
import { openAnswerLink } from './AiAnswer';
import type { AiDocument } from '@app-types/ai';

/**
 * A Jewel AI document as the design system's DocumentCard / `aiDocument`
 * bubble draws it. Only wiring: which handlers a card gets depends on where
 * it is (the asker's AI chat, or a chat it was sent to).
 */
export interface AiDocumentActions {
  onOpen?: () => void;
  onSendToChat?: () => void;
  onDownload?: () => void;
  onCopy?: () => void;
  onRetry?: () => void;
}

export function aiDocumentCardProps(
  doc: AiDocument,
  opts: AiDocumentActions & {
    /** S3 no longer has it and this phone has no copy. */
    expired?: boolean;
    /** Show what it cost ("Uses 2 answers"): only to the one who asked. */
    showCost?: boolean;
  } = {},
): Omit<DocumentCardProps, 'tone' | 'testID'> {
  const openable = isOpenable(doc) && !opts.expired;
  return {
    kind: doc.kind,
    title: doc.title,
    summary: outlineSummary(doc),
    status: opts.expired ? 'expired' : doc.status,
    progress: doc.progress ?? undefined,
    sections: doc.sections ?? undefined,
    charts: doc.charts ?? undefined,
    answers: opts.showCost ? answersUsed(doc) : undefined,
    onOpen: openable ? opts.onOpen : undefined,
    onSendToChat: openable ? opts.onSendToChat : undefined,
    onDownload: openable ? opts.onDownload : undefined,
    onCopy: openable ? opts.onCopy : undefined,
    onRetry: doc.status === 'failed' ? opts.onRetry : undefined,
  };
}

/** A MessageBubble body: the chat reply (Markdown, may be empty) and the card. */
export function aiDocumentContent(
  text: string,
  doc: AiDocument,
  opts: Parameters<typeof aiDocumentCardProps>[1] = {},
): AiDocumentMessageContent {
  return {
    kind: 'aiDocument',
    text: text.trim() ? text : undefined,
    document: aiDocumentCardProps(doc, opts),
    onLinkPress: openAnswerLink,
  };
}
