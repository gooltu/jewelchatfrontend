import { MSG_TYPE, type ChatMessage } from '@app-types/chat';
import { albumCaption, albumKeyOf, groupAlbumRuns } from './mediaAlbum';

function msg(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    _ID: 1,
    SEQUENCE: 1,
    CREATED_TIME: 1,
    CREATOR_JID: 'a@x',
    MSG_TYPE: MSG_TYPE.IMAGE,
    MSG_TEXT: 'Photo',
    IS_STARRED: 0,
    ...overrides,
  } as ChatMessage;
}

const ids = (runs: ReturnType<typeof groupAlbumRuns>) =>
  runs.map((run) => (run.kind === 'album' ? run.items.map((m) => m._ID) : run.message._ID));

describe('groupAlbumRuns', () => {
  it('folds consecutive items of one album into one run, in album order', () => {
    // Newest-first, as ChatDetailScreen lists them.
    const messages = [
      msg({ _ID: 4, SEQUENCE: 4, MSG_TYPE: MSG_TYPE.TEXT, MSG_TEXT: 'nice' }),
      msg({
        _ID: 3,
        SEQUENCE: 3,
        MEDIA_GROUP_ID: 'g',
        MEDIA_GROUP_INDEX: 2,
        MSG_TYPE: MSG_TYPE.VIDEO,
      }),
      msg({ _ID: 2, SEQUENCE: 2, MEDIA_GROUP_ID: 'g', MEDIA_GROUP_INDEX: 1 }),
      msg({ _ID: 1, SEQUENCE: 1, MEDIA_GROUP_ID: 'g', MEDIA_GROUP_INDEX: 0 }),
    ];
    expect(ids(groupAlbumRuns(messages))).toEqual([4, [1, 2, 3]]);
  });

  it('keeps a lone item of an album, and lone photos, as plain messages', () => {
    const messages = [
      msg({ _ID: 3, MEDIA_GROUP_ID: 'g', MEDIA_GROUP_INDEX: 1 }),
      msg({ _ID: 2, MSG_TYPE: MSG_TYPE.TEXT }),
      msg({ _ID: 1, MEDIA_GROUP_ID: 'g', MEDIA_GROUP_INDEX: 0 }),
      msg({ _ID: 0 }),
    ];
    expect(ids(groupAlbumRuns(messages))).toEqual([3, 2, 1, 0]);
  });

  it('never merges two senders who happen to use the same album id', () => {
    const messages = [
      msg({ _ID: 4, CREATOR_JID: 'b@x', MEDIA_GROUP_ID: 'g', MEDIA_GROUP_INDEX: 1 }),
      msg({ _ID: 3, CREATOR_JID: 'b@x', MEDIA_GROUP_ID: 'g', MEDIA_GROUP_INDEX: 0 }),
      msg({ _ID: 2, CREATOR_JID: 'a@x', MEDIA_GROUP_ID: 'g', MEDIA_GROUP_INDEX: 1 }),
      msg({ _ID: 1, CREATOR_JID: 'a@x', MEDIA_GROUP_ID: 'g', MEDIA_GROUP_INDEX: 0 }),
    ];
    expect(ids(groupAlbumRuns(messages))).toEqual([
      [3, 4],
      [1, 2],
    ]);
  });

  it('only groups photos and videos', () => {
    expect(albumKeyOf(msg({ MSG_TYPE: MSG_TYPE.VOICE, MEDIA_GROUP_ID: 'g' }))).toBeNull();
    expect(albumKeyOf(msg({ MEDIA_GROUP_ID: 'g' }))).toBe('a@x|g');
  });
});

describe('albumCaption', () => {
  it("takes the first item's caption, else any item's, ignoring blanks", () => {
    expect(albumCaption([msg({ MEDIA_CAPTION: 'Goa' }), msg({ MEDIA_CAPTION: 'x' })])).toBe('Goa');
    expect(albumCaption([msg({ MEDIA_CAPTION: '  ' }), msg({ MEDIA_CAPTION: 'later' })])).toBe(
      'later',
    );
    expect(albumCaption([msg({})])).toBeNull();
  });
});
