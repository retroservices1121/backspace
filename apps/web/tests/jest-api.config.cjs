module.exports = {
  rootDir: '..',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/**/*.api.js'],
  modulePaths: ['<rootDir>/src'],
  moduleNameMapper: { '^@src/(.*)$': '<rootDir>/src/$1' },
  transform: { '^.+\\.ts$': '<rootDir>/tests/transform-api.cjs' },
};
