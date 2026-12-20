module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { diagnostics: false }],
    '^.+\\.m?js$': '<rootDir>/jest-esm-compat.cjs',
  },
  transformIgnorePatterns: [
    'node_modules/(?!(\\.pnpm/|@nestjs/|file-type/|load-esm/|strtok3/|token-types/|peek-readable/|uint8array-extras/|@standard-schema/|uid/))',
  ],
};
