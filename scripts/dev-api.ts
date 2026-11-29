import { createServer } from "node:http";
import handler from "../api/sky.js";
createServer((req, res) => {
  if (req.url?.split("?")[0] === "/api/sky") void handler(req, res);
  else {
    res.writeHead(404);
    res.end();
  }
}).listen(4174, "0.0.0.0", () =>
  console.log("Sky secure API: http://localhost:4174"),
);
