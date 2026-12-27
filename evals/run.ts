import { main } from "./src/cli.js";
main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(2); });
