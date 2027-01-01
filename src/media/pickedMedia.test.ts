import { acceptPickedMedia } from './pickedMedia';
import type { PickedMedia } from './mediaUploadService';

jest.mock('./mediaUploadService', () => ({
  checkMediaCaps: (media: { fileSize?: number }) =>
    (media.fileSize ?? 0) > 100 ? { ok: false, reason: 'Too big.' } : { ok: true },
}));

const asset = (uri: string, fileSize = 1) => ({ uri, fileSize, type: 'image' }) as PickedMedia;

describe('acceptPickedMedia', () => {
  it('keeps every file under the caps', () => {
    expect(acceptPickedMedia([asset('a'), asset('b')])).toEqual({
      accepted: [asset('a'), asset('b')],
      problem: null,
    });
  });

  it("gives the cap's own reason when the only file is refused", () => {
    expect(acceptPickedMedia([asset('a', 500)])).toEqual({ accepted: [], problem: 'Too big.' });
  });

  it('keeps the good files and counts the refused ones', () => {
    const { accepted, problem } = acceptPickedMedia([asset('a'), asset('b', 500), asset('c')]);
    expect(accepted.map((a) => a.uri)).toEqual(['a', 'c']);
    expect(problem).toBe("1 of the files can't be sent. Too big.");
  });

  it('stops at the limit and says so', () => {
    const { accepted, problem } = acceptPickedMedia([asset('a'), asset('b'), asset('c')], 2);
    expect(accepted.map((a) => a.uri)).toEqual(['a', 'b']);
    expect(problem).toBe('You can send up to 2 photos and videos at once.');
  });
});
