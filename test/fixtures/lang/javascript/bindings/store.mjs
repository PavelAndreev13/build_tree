export const PAGE_SIZE = 20,
  DEFAULT_FILTERS = {
    archived: false,
  };
let cursor;
var legacyMode = false;
const { env, argv } = process;
const [first, ...rest] = argv;

const double = (n) => n * 2;
const sum = function (values) {
  let total = 0;
  for (const value of values) total += value;
  return total;
};
let onMessage = async (event) => {
  const data = await event.json();
  return data;
};
export const identity = value => value;
const Point = class {
  norm() {
    return Math.hypot(this.x, this.y);
  }
};
const settings = {
  theme: 'dark',
  get label() {
    return this.theme;
  },
  reset() {
    const fallback = 'dark';
    this.theme = fallback;
  },
};
const cachedDouble = memoize((n) => double(n));

if (!globalThis.structuredClone) {
  var clonePolyfill = (value) => JSON.parse(JSON.stringify(value));
}

try {
  const probe = new Intl.Segmenter();
} catch {
  cursor = null;
}

export default settings;
export { double, sum as total, Point as Vector };
