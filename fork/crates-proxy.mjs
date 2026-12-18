// Local HTTP mirror of crates.io for Cargo, fetched with Node's TLS: this Mac's libcurl rejects the crates.io certificates.
import * as NodeHttp from "node:http";

const port = Number(process.argv[2] ?? 47811);
const base = `http://127.0.0.1:${port}`;

const upstreamFor = (url) =>
  url.startsWith("/index/")
    ? `https://index.crates.io/${url.slice("/index/".length)}`
    : url.startsWith("/dl/")
      ? `https://static.crates.io/crates/${url.slice("/dl/".length)}`
      : null;

NodeHttp.createServer(async (req, res) => {
  try {
    const url = req.url ?? "/";
    if (url === "/index/config.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ dl: `${base}/dl`, api: "https://crates.io" }));
      return;
    }
    const upstream = upstreamFor(url);
    if (upstream === null) {
      res.writeHead(404).end();
      return;
    }
    const response = await fetch(upstream);
    res.writeHead(response.status, {
      "content-type": response.headers.get("content-type") ?? "application/octet-stream",
    });
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    res.writeHead(502).end(String(error));
  }
}).listen(port, "127.0.0.1", () => console.log(`crates proxy on ${base}`));
