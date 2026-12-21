const fs = require('fs');

function fixAppxManifest(manifestPath) {
  let xml = fs.readFileSync(manifestPath, 'utf8');
  // Normalize double-escaped (&amp;amp;) or unescaped (&) ampersands to a single &amp;
  xml = xml
    .replace(/&(amp;)+/g, '&')
    .replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
  // Ensure transparent tile/taskbar background color (no opaque plate behind the app icon)
  xml = xml.replace(/BackgroundColor="[^"]*"/g, 'BackgroundColor="transparent"');
  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log('[MSIX] Normalized XML entities in AppxManifest.xml:', manifestPath);
}

module.exports = fixAppxManifest;
module.exports.default = fixAppxManifest;
