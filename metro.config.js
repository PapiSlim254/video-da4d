const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// .cube LUTs ship inside the JS bundle and are installed into Documents on
// first launch.
config.resolver.assetExts = [...new Set([...config.resolver.assetExts, 'cube'])];

module.exports = config;
