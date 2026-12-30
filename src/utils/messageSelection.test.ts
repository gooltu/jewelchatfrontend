import { MSG_TYPE, type ChatMessage } from '@app-types/chat';
import {
  allStarred,
  canCopySelection,
  forwardedToastTitle,
  selectionCopyText,
  sortInChatOrder,
} from './messageSelection';

function msg(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    _ID: 1,
    SEQUENCE: 1,
    CREATED_TIME: 1,
    MSG_TYPE: MSG_TYPE.TEXT,
    MSG_TEXT: '',
    IS_STARRED: 0,
    ...overrides,
  } as ChatMessage;
}

describe('messageSelection', () => {
  const a = msg({ _ID: 1, SEQUENCE: 1, MSG_TEXT: 'first' });
  const b = msg({ _ID: 2, SEQUENCE: 2, MSG_TEXT: 'second' });
  const c = msg({ _ID: 3, SEQUENCE: 3, MSG_TEXT: 'third' });

  it('sorts a tap-order selection into chat order without mutating it', () => {
    const tapped = [c, a, b];
    expect(sortInChatOrder(tapped).map((m) => m._ID)).toEqual([1, 2, 3]);
    expect(tapped.map((m) => m._ID)).toEqual([3, 1, 2]);
  });

  it('breaks SEQUENCE ties by time, then local id', () => {
    const x = msg({ _ID: 9, SEQUENCE: 5, CREATED_TIME: 20 });
    const y = msg({ _ID: 8, SEQUENCE: 5, CREATED_TIME: 10 });
    const z = msg({ _ID: 7, SEQUENCE: 5, CREATED_TIME: 10 });
    expect(sortInChatOrder([x, y, z]).map((m) => m._ID)).toEqual([7, 8, 9]);
  });

  it('copies text in chat order, one per line', () => {
    expect(selectionCopyText([c, a, b])).toBe('first\nsecond\nthird');
  });

  it('copies a Jewel AI answer as plain text', () => {
    const answer = { ...b, MSG_TEXT: '### Title', AI_MODEL: 'deepseek' };
    expect(selectionCopyText([a, answer], (md) => md.replace('### ', ''))).toBe('first\nTitle');
  });

  it('offers copy only when everything selected is text', () => {
    expect(canCopySelection([a, b])).toBe(true);
    expect(canCopySelection([a, msg({ MSG_TYPE: MSG_TYPE.IMAGE })])).toBe(false);
    expect(canCopySelection([])).toBe(false);
  });

  it('unstars only when every selected message is starred', () => {
    expect(allStarred([msg({ IS_STARRED: 1 }), msg({ IS_STARRED: 1 })])).toBe(true);
    expect(allStarred([msg({ IS_STARRED: 1 }), msg({ IS_STARRED: 0 })])).toBe(false);
    expect(allStarred([])).toBe(false);
  });
});

describe('forwardedToastTitle', () => {
  it('uses "chat" for one and "chats" for several', () => {
    expect(forwardedToastTitle(1)).toBe('Forwarded to 1 chat');
    expect(forwardedToastTitle(3)).toBe('Forwarded to 3 chats');
  });
});
