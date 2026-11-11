const path = require('node:path');
const { fileURLToPath } = require('node:url');

/**
 * Accept only the exact local document shipped with the desktop application.
 * A file:// prefix alone would also trust unrelated local HTML documents.
 */
function isTrustedRendererUrl(senderUrl, expectedPath) {
  if (typeof senderUrl !== 'string' || typeof expectedPath !== 'string') return false;

  try {
    const parsedUrl = new URL(senderUrl);
    if (parsedUrl.protocol !== 'file:') return false;

    const senderPath = path.resolve(fileURLToPath(parsedUrl));
    const trustedPath = path.resolve(expectedPath);
    return senderPath === trustedPath;
  } catch {
    return false;
  }
}

module.exports = { isTrustedRendererUrl };
