/** Test preload: a test that does not stub `fetch` fails here instead of reaching the network. */
globalThis.fetch = (input) => {
  const url = input instanceof Request ? input.url : String(input);
  return Promise.reject(new Error(`Tests must not use the network: stub fetch for ${url}`));
};
