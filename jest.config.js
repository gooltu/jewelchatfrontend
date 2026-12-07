// @nocturnalflow/design-system is a `file:` symlink to ../NocturnalFlowRN,
// which has its own node_modules. Jest resolves from the symlink's real path,
// so without this a test that imports the package gets NocturnalFlowRN's
// React, Reanimated, etc. next to this app's copies (two Reacts break hooks).
// Same fix as metro.config.js: resolve every package it declares as a peer
// dependency from this app's node_modules.
const designSystemPeers = Object.keys(
  require('../NocturnalFlowRN/packages/design-system/package.json').peerDependencies,
);
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
const designSystemPeerMappers = Object.fromEntries(
  designSystemPeers.map((name) => [
    `^${escapeRegExp(name)}(/.*)?$`,
    `<rootDir>/node_modules/${name}$1`,
  ]),
);

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  moduleNameMapper: {
    '^@assets/(.*)$': '<rootDir>/src/assets/$1',
    '^@database/(.*)$': '<rootDir>/src/database/$1',
    '^@navigation/(.*)$': '<rootDir>/src/navigation/$1',
    '^@gameserver/(.*)$': '<rootDir>/src/gameserver/$1',
    '^@chatserver/(.*)$': '<rootDir>/src/chatserver/$1',
    '^@services/(.*)$': '<rootDir>/src/services/$1',
    '^@hooks/(.*)$': '<rootDir>/src/hooks/$1',
    '^@notifications/(.*)$': '<rootDir>/src/notifications/$1',
    '^@store/(.*)$': '<rootDir>/src/store/$1',
    '^@components/(.*)$': '<rootDir>/src/components/$1',
    '^@app-types/(.*)$': '<rootDir>/src/types/$1',
    '^@config/(.*)$': '<rootDir>/src/config/$1',
    '^@media/(.*)$': '<rootDir>/src/media/$1',
    // jest-expo's "react-native" export condition otherwise resolves immer
    // (a @reduxjs/toolkit dependency) to its unparsable legacy-esm build —
    // force the CJS build any time a slice/toolkit import pulls it in.
    '^immer$': '<rootDir>/node_modules/immer/dist/cjs/index.js',
    ...designSystemPeerMappers,
  },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg)',
  ],
  setupFiles: ['./jest.setup.js'],
  // Claude Code session worktrees live under .claude/worktrees/ with their
  // own copy of the sources (and node_modules), which Jest would otherwise
  // collect and fail to run.
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/.claude/'],
  modulePathIgnorePatterns: ['<rootDir>/.claude/'],
};
