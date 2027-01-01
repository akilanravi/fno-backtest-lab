/* Background worker: runs strategies so that the page never freezes. */
importScripts('core.js', 'engine.js', 'formula.js', 'data.js');
let store;
onmessage = async ({ data: m }) => { if (m.type === 'init') { store = new FX.Store(m.base, m.man); return; } postMessage({ id: m.id, r: await FX.job(store, m) }); };
