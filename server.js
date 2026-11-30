const http = require('node:http');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { createDeal, publicDeal, gradeDeal } = require('./poker');

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
]);
const deals = new Map();
const dealLimit = 1000;

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 4096) chunks.push(chunk);
  }
  if (size > 4096) throw new Error('Request too large');
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function validSelections(selections, deal) {
  if (!Array.isArray(selections) || selections.length === 0 || selections.length > deal.players.length) return false;
  const ids = new Set();
  for (const selection of selections) {
    if (!selection || !Number.isInteger(selection.id) || selection.id < 1 ||
        selection.id > deal.players.length || ids.has(selection.id)) return false;
    ids.add(selection.id);
    if (selection.category !== undefined &&
        (!Number.isInteger(selection.category) || selection.category < 0 || selection.category > 8)) return false;
    if (selection.cards !== undefined &&
        (!Array.isArray(selection.cards) || selection.cards.length > 5 ||
         selection.cards.some(card => typeof card !== 'string' || !/^[2-9TJQKA][shdc]$/.test(card)))) return false;
  }
  return true;
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && assets.has(url.pathname)) {
      const [file, type] = assets.get(url.pathname);
      const content = await readFile(path.join(__dirname, 'public', file));
      response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
      return response.end(content);
    }

    if (request.method === 'POST' && ['/api/deals', '/api/answers'].includes(url.pathname)) {
      let data;
      try {
        data = await readJson(request);
        if (!data || typeof data !== 'object') throw new Error('Expected object');
      } catch {
        return json(response, 400, { error: 'Не удалось прочитать запрос.' });
      }

      if (url.pathname === '/api/deals') {
        const { count, mode } = data;
        if (!Number.isInteger(count) || count < 4 || count > 8 || !['random', 'challenge'].includes(mode)) {
          return json(response, 400, { error: 'Выбери режим и от 4 до 8 игроков.' });
        }
        const deal = createDeal(count, mode);
        if (deals.size >= dealLimit) deals.delete(deals.keys().next().value);
        deals.set(deal.id, deal);
        return json(response, 201, publicDeal(deal));
      }

      const deal = deals.get(data.id);
      if (!deal) return json(response, 404, { error: 'Раздача больше недоступна. Начни новую.' });
      if (!validSelections(data.selections, deal)) {
        return json(response, 400, { error: 'Проверь выбранных игроков и карты.' });
      }
      return json(response, 200, gradeDeal(deal, data.selections));
    }

    return json(response, 404, { error: 'Страница не найдена.' });
  } catch (error) {
    console.error(error);
    return json(response, 500, { error: 'Сервер не смог обработать запрос. Попробуй ещё раз.' });
  }
});

const port = process.env.PORT ?? 3000;
server.listen(Number(port), '127.0.0.1', () => {
  console.log(`Тренажёр открыт по адресу http://127.0.0.1:${server.address().port}`);
});
