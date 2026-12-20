const http = require('http');
const port = process.env.PORT || 3000;
const server = http.createServer((req, res) => {
  res.writeHead(200, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  if (req.method === 'OPTIONS') { res.end('{}'); return; }
  res.end(JSON.stringify({ ok: true, service: 'tiktok-cafe-bridge', path: req.url }));
});
server.listen(port, '0.0.0.0', () => console.log('Listening on ' + port));
