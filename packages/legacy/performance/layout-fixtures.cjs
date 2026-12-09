const crypto = require('node:crypto');
const A4 = require('../lib/boxes/a4').default;
const block = require('../lib/content/block').default;
const document = require('../lib/content/document').default;
const page = require('../lib/content/page').default;
const text = require('../lib/content/text').default;
const helvetica = require('../lib/font/helvetica').default;
const layouter = require('../lib/vdom/layouter').default;
const reduce = require('../lib/vdom/reduce').default;
const renderer = require('../lib/vdom/renderer').default;

const fixtures = {
  left: { align: 'left', sizes: [8], width: 110, lines: ['Hello World', 'AVATAR To WA kerning and words'] },
  center: { align: 'center', sizes: [10.5], width: 120, lines: ['Repeated label', 'A centered line with wrapping'] },
  right: { align: 'right', sizes: [7.25], width: 90, lines: ['Repeated label', 'A right aligned line with wrapping'] },
  whitespace: { align: 'center', sizes: [6], width: 120, lines: ['', '  leading  and trailing  ', 'first\n\nthird\n'] },
  names: { align: 'left', sizes: [8], width: 100, lines: ['Müller Ångström François (Name) \\ test', 'Żółć Červený'] },
  longWord: { align: 'left', sizes: [8], width: 94, lines: [`prefix ${'W'.repeat(100)}`] },
  handlingUnits: {
    align: 'right', sizes: [6, 8, 10.5], width: 180,
    lines: Array.from({ length: 20 }, (_, i) => `HU ${i + 1}: Delivered 500 kg, repeated document labels`)
  },
  pages: { align: 'center', sizes: [8, 10], width: 140, pages: 2, lines: ['Repeated label', 'Second repeated label', 'AVATAR To WA'] }
};

function layoutFixture(fixture, font = helvetica) {
  const pages = Array.from({ length: fixture.pages || 1 }, () => {
    const rows = fixture.lines.map((line, index) => {
      const style = {
        fontSize: fixture.sizes[index % fixture.sizes.length],
        textAlign: fixture.align,
        lineHeight: 1.2,
        maxWidth: fixture.width
      };
      return block({ style }, [text({ str: line })]);
    });
    return page({ mediaBox: A4 }, [block({ style: { position: 'fixed', top: 40, left: 40, width: fixture.width } }, rows)]);
  });
  const tree = document({}, pages);
  const context = {
    width: 595.28, height: 841.89, maxWidth: 595.28, maxHeight: 841.89,
    mediaBox: A4, ax: 0, ay: 0, font, fontSize: 8, lineHeight: 1.2,
    fonts: { get: () => font }
  };
  const reduced = reduce(tree, context);
  layouter(reduced, context);
  return reduced;
}

function renderFixture(fixture) {
  const tree = layoutFixture(fixture);
  constructableComponents(tree);
  const chunks = [];
  renderer(tree).write(chunk => chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk)));
  const bytes = Buffer.concat(chunks);
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

// The original Babel build lowered arrow components to constructors. The
// workspace's allowJs compiler leaves arrows intact, while the historical
// renderer still invokes components with `new`. Adapt only the test graph so
// byte comparisons exercise the same historical component bodies and writer.
function constructableComponents(node) {
  const component = node.component;
  if (typeof component === 'function' && !component.prototype) {
    node.component = function LegacyComponent(props, context) {
      return component(props, context);
    };
  }
  (node.children || []).forEach(constructableComponents);
}

module.exports = { fixtures, layoutFixture, renderFixture };
