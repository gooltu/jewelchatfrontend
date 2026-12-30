/**
 * The design system's Markdown → plain text, on its own, for code that
 * must not load the component library (the database layer writing a
 * chat-list preview). It is pure: no React or native imports. Everything
 * else comes through index.ts.
 */
export { markdownToPlainText } from '@nocturnalflow/design-system/src/components/molecules/MarkdownMessage/plainText';
