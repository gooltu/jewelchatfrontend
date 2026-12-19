import { normalizeSharedUri } from './sharedMedia';

jest.mock('expo-file-system', () => ({ Directory: jest.fn(), File: jest.fn(), Paths: {} }));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {} }));
jest.mock('expo-video', () => ({ createVideoPlayer: jest.fn() }));

describe('normalizeSharedUri', () => {
  it("turns Android's single-slash file URIs into file:/// ones", () => {
    expect(normalizeSharedUri('file:/data/user/0/app/cache/expo-sharing/a/b.jpg')).toBe(
      'file:///data/user/0/app/cache/expo-sharing/a/b.jpg',
    );
  });
  it('leaves proper file:// and content:// URIs alone', () => {
    expect(normalizeSharedUri('file:///var/a.jpg')).toBe('file:///var/a.jpg');
    expect(normalizeSharedUri('content://media/external/1')).toBe('content://media/external/1');
  });
  it('adds a scheme to a bare path', () => {
    expect(normalizeSharedUri('/var/a.jpg')).toBe('file:///var/a.jpg');
  });
});
