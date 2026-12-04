const fs = require('node:fs');
const path = require('node:path');

const source = path.resolve(__dirname, '../theme-shop-assets');
const destination = path.resolve(__dirname, '../dist/theme-shop-assets');

fs.cpSync(source, destination, { recursive: true });
