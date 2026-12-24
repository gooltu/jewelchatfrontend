// Global test setup for jest-expo. Individual test files mock
// module-specific native APIs (e.g. expo-sqlite) as needed.

// react-native-compressor is a native Nitro module whose JS ships as ESM that
// Jest can't parse. Any test that imports media/mediaUploadService pulls it in,
// so stub it here; mediaUploadService.test.ts overrides it with its own mock.
jest.mock('react-native-compressor', () => ({
  Video: { compress: jest.fn(async (uri) => uri) },
}));
