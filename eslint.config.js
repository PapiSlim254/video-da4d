const expoConfig = require('eslint-config-expo/flat');

module.exports = [
  ...expoConfig,
  {
    ignores: ['dist/*', 'node_modules/*', '.expo/*', 'docs/*'],
  },
  {
    rules: {
      // React 19 + plain JS project: prop-types are not used anywhere.
      'react/prop-types': 'off',
    },
  },
];
