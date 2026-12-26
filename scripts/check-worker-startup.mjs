/**
 * Import-time smoke test for the Cloudflare Worker module graph.
 * The Worker must not call crypto.getRandomValues while modules are evaluated.
 */
const originalCrypto = globalThis.crypto;
let randomCalls = 0;

Object.defineProperty(globalThis, 'crypto', {
  configurable: true,
  value: new Proxy(originalCrypto, {
    get(target, property) {
      if (property === 'getRandomValues') {
        return () => {
          randomCalls += 1;
          throw new Error('crypto.getRandomValues was called during module startup');
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }),
});

try {
  await import('../src/index.js?startup-check=1');
  if (randomCalls !== 0) {
    throw new Error(`Worker startup made ${randomCalls} random-value call(s).`);
  }
  console.log('PASS: Worker module graph imports without generating random values at global scope.');
} finally {
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: originalCrypto,
  });
}
