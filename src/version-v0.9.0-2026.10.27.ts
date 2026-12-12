import packageData from '../package.json' with { type: 'json' };

export const APP_VERSION = packageData.version;
