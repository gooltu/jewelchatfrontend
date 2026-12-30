import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import * as Clipboard from 'expo-clipboard';
import { Copy, Download, FileX, Forward, WifiOff } from 'lucide-react-native';
import { EmptyState, Toast, spacing, useStyles, useTheme, type ThemeColors } from '@components/design-system';
import { openAnswerLink } from '@components/shared/ai/AiAnswer';
import * as aiDocumentService from '@services/aiDocumentService';
import { documentMessageText, isOpenable, parseDocument, serializeDocument, sharedDocument } from '../../../utils/aiDocument';
import type { AppStackOptions, RootScreenProps } from '@navigation/types';

const KIND_LABEL = { report: 'Report', study: 'Study notes', letter: 'Letter', data: 'Data', guide: 'Guide' } as const;

type PageState = { kind: 'loading' } | { kind: 'ready'; html: string } | { kind: 'expired' } | { kind: 'error' };

/**
 * A Jewel AI document's page (ServerProjextX "Jewel AI documents"), from the
 * asker's AI chat or from a chat it was sent to. The page is one
 * self-contained HTML file, fetched once and kept on this phone
 * (services/aiDocumentService.ts), and shown in a WebView in the app's theme.
 *
 * The page talks to the app only by postMessage: `copy` (a code block's Copy
 * button) and `link` (a tapped link; only web and mail links open, in the
 * browser). The WebView never navigates away from the page.
 *
 * Header actions: Send to chat (the card, through ForwardMessage), Download
 * PDF (the system print dialog's "Save as PDF") and Copy (the whole text).
 */
export function AiDocumentScreen({ route, navigation }: RootScreenProps<'AiDocument'>) {
  const styles = useStyles(makeStyles);
  const { themeName } = useTheme();
  const doc = useMemo(() => parseDocument(route.params.document), [route.params.document]);
  const [attempt, setAttempt] = useState(0);
  // The outcome of the load for `attempt`; until it comes, the page is loading.
  const [loaded, setLoaded] = useState<{ attempt: number; page: PageState } | null>(null);
  const [toast, setToast] = useState<{ variant: 'success' | 'warning'; title: string } | null>(null);
  const page: PageState = !isOpenable(doc)
    ? { kind: 'expired' }
    : loaded?.attempt === attempt
      ? loaded.page
      : { kind: 'loading' };

  useEffect(() => {
    if (!isOpenable(doc)) return;
    let live = true;
    aiDocumentService
      .loadDocumentPage(doc)
      .then((html) => live && setLoaded({ attempt, page: { kind: 'ready', html } }))
      .catch((err: unknown) => {
        if (!live) return;
        const kind = err instanceof aiDocumentService.AiDocumentExpiredError ? 'expired' : 'error';
        setLoaded({ attempt, page: { kind } });
      });
    return () => {
      live = false;
    };
  }, [doc, attempt]);

  const failed = useCallback((err: unknown) => {
    setToast({
      variant: 'warning',
      title:
        err instanceof aiDocumentService.AiDocumentExpiredError
          ? 'This document is no longer available.'
          : "Couldn't load the document. Check your connection and try again.",
    });
  }, []);

  useLayoutEffect(() => {
    const ready = page.kind === 'ready' && !!doc;
    const options: AppStackOptions = {
      title: doc?.title ?? 'Document',
      headerProps: {
        subtitle: doc ? `${KIND_LABEL[doc.kind]} · Jewel AI${doc.status === 'partial' ? ' · Unfinished' : ''}` : undefined,
        actions: ready
          ? [
              {
                key: 'send',
                label: 'Send to chat',
                icon: Forward,
                onPress: () =>
                  navigation.navigate('ForwardMessage', {
                    texts: [{ text: documentMessageText(doc), aiModel: 'auto', aiDocument: serializeDocument(sharedDocument(doc)) }],
                  }),
              },
              {
                key: 'download',
                label: 'Download PDF',
                icon: Download,
                onPress: () => void aiDocumentService.printDocument(doc).catch(failed),
              },
              {
                key: 'copy',
                label: 'Copy text',
                icon: Copy,
                onPress: () =>
                  void aiDocumentService
                    .copyDocumentText(doc)
                    .then(() => setToast({ variant: 'success', title: 'Document copied' }))
                    .catch(failed),
              },
            ]
          : [],
      },
    };
    navigation.setOptions(options);
  }, [navigation, doc, page.kind, failed]);

  const onMessage = useCallback((event: WebViewMessageEvent) => {
    let message: { type?: unknown; text?: unknown; href?: unknown };
    try {
      message = JSON.parse(event.nativeEvent.data) as typeof message;
    } catch {
      return;
    }
    if (message.type === 'copy' && typeof message.text === 'string') {
      void Clipboard.setStringAsync(message.text);
      setToast({ variant: 'success', title: 'Code copied' });
    } else if (message.type === 'link' && typeof message.href === 'string') {
      openAnswerLink(message.href);
    }
  }, []);

  // The page is loaded as a string; any other navigation (a link the page
  // script didn't catch) opens outside, if it's a web or mail link, or not at all.
  const onShouldStart = useCallback((request: ShouldStartLoadRequest) => {
    if (request.url === 'about:blank' || request.url.startsWith('data:')) return true;
    if (request.isTopFrame === false) return false;
    openAnswerLink(request.url);
    return false;
  }, []);

  const readyHtml = page.kind === 'ready' ? page.html : null;
  const html = useMemo(
    () => (readyHtml ? aiDocumentService.withHtmlClass(readyHtml, themeName === 'dark' ? 'theme-dark' : 'theme-light') : null),
    [readyHtml, themeName],
  );

  return (
    <SafeAreaView testID="ai-document.screen" style={styles.container} edges={['bottom']}>
      {html ? (
        <WebView
          testID="ai-document.page"
          style={styles.web}
          source={{ html, baseUrl: 'about:blank' }}
          originWhitelist={['about:*', 'data:*']}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={onShouldStart}
          setSupportMultipleWindows={false}
          allowFileAccess={false}
          javaScriptCanOpenWindowsAutomatically={false}
          // The page's own background, so there's no white flash in dark mode.
          containerStyle={styles.web}
        />
      ) : page.kind === 'loading' ? (
        <View testID="ai-document.loading" style={styles.center}>
          <ActivityIndicator color={styles.spinner.color} />
        </View>
      ) : page.kind === 'expired' ? (
        <EmptyState
          testID="ai-document.expired"
          icon={FileX}
          title="This document is no longer available"
          description="Documents are kept for a limited time. Ask Jewel AI again to get a new one."
        />
      ) : (
        <EmptyState
          testID="ai-document.error"
          icon={WifiOff}
          title="Couldn't load the document"
          description="Check your connection and try again."
          actionLabel="Try again"
          onAction={() => setAttempt((n) => n + 1)}
        />
      )}
      {toast ? (
        <View style={styles.toastWrap}>
          <Toast testID="ai-document.toast" variant={toast.variant} title={toast.title} onDismiss={() => setToast(null)} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    web: { flex: 1, backgroundColor: colors.surface },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    spinner: { color: colors.primary },
    toastWrap: { position: 'absolute', left: spacing.md, right: spacing.md, top: spacing.md },
  });
