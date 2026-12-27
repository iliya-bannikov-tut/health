import { storageService } from "../../packages/runtime/storage.ts";

await storageService().listen({ host: "0.0.0.0", port: 3000 });
