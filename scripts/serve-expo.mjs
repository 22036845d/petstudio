import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root = fileURLToPath(new URL("../apps/mobile/dist/", import.meta.url));
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".ttf": "font/ttf",
  ".json": "application/json",
};
createServer(async (req, res) => {
  try {
    const file = path.resolve(root, "." + new URL(req.url, "http://localhost").pathname);
    if (file !== root.slice(0, -1) && !file.startsWith(root)) throw Error("invalid path");
    let data;
    let ext = path.extname(file);
    try {
      data = await readFile(file);
    } catch {
      data = await readFile(root + "index.html");
      ext = ".html";
    }
    res.writeHead(200, { "Content-Type": types[ext] ?? "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(8083, "127.0.0.1", () => console.log("Expo Web test export: http://localhost:8083"));
