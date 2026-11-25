// Development has complete, isolated demo data unless .env sets MAITIAN_DEMO=0.
process.env.MAITIAN_DEV = "1";
await import("./index.js");
export {};
