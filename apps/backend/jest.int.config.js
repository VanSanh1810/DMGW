module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test/integration'],
  testRegex: '.*\\.int-spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  globalSetup: '<rootDir>/test/integration/global-setup.ts',
  testTimeout: 30000,
  maxWorkers: 2,
  transform: {
    '^.+\\.ts$': ['ts-jest', { diagnostics: false }],
    '^.+\\.m?js$': '<rootDir>/jest-esm-compat.cjs',
  },
  transformIgnorePatterns: [
    'node_modules/(?!(\\.pnpm/|@nestjs/|file-type/|load-esm/|strtok3/|token-types/|peek-readable/|uint8array-extras/|@standard-schema/|uid/))',
  ],
};
