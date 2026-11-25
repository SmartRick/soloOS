await import('./followers.mjs'); // database initialization only; no collection
const { startWeb } = await import('./web.mjs');
const server = startWeb({ port: 0, host: '127.0.0.1', apiOnly: true, onListening(address) {
  process.send?.({ type: 'ready', port: address.port });
} });
const close = () => server.close(() => process.exit(0));
process.on('disconnect', close);
process.on('SIGTERM', close);
process.on('SIGINT', close);
