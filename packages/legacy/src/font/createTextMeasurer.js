import BaseFont from './BaseFont';

const baseWidth = BaseFont.prototype.width;

/** One synchronous layout owns this cache; nothing is stored on shared fonts. */
export default function createTextMeasurer(maxEntries = 2048, maxTextLength = 512) {
  const fonts = new WeakMap();
  const omittedSize = {};
  const negativeZero = {};
  let entries = 0;

  return function measure(font, text, size) {
    const width = font.width;
    // Preserve omitted vs explicit undefined without allocating a rest array.
    const hasSize = arguments.length > 2;
    if (typeof text !== 'string' || text.length > maxTextLength || maxEntries <= 0) {
      return hasSize ? width.call(font, text, size) : width.call(font, text);
    }

    // BaseFont multiplies its unit measurement by size as its final operation.
    // Do not assume that custom/overridden width functions scale linearly.
    const unscaled = width === baseWidth;
    let key = size;
    if (unscaled) key = 1;
    else if (!hasSize) key = omittedSize;
    else if (Object.is(size, -0)) key = negativeZero;
    let cached = fonts.get(font);
    if (!cached || cached.width !== width) {
      cached = { width, sizes: new Map() };
      fonts.set(font, cached);
    }
    let texts = cached.sizes.get(key);
    const scale = size === undefined ? 1 : size;
    if (texts && texts.has(text)) {
      const value = texts.get(text);
      return unscaled ? value * scale : value;
    }

    const value = unscaled || !hasSize ? width.call(font, text) : width.call(font, text, size);
    if (entries < maxEntries) {
      if (!texts) {
        texts = new Map();
        cached.sizes.set(key, texts);
      }
      texts.set(text, value);
      entries++;
    }
    return unscaled ? value * scale : value;
  };
}
