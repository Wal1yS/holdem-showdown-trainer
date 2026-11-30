const { randomInt, randomUUID } = require('node:crypto');

const ranks = '23456789TJQKA';
const suits = 'shdc';
const deck = [...ranks].flatMap(rank => [...suits].map(suit => rank + suit));
const categories = [
  'Старшая карта', 'Пара', 'Две пары', 'Тройка', 'Стрит',
  'Флеш', 'Фулл-хаус', 'Каре', 'Стрит-флеш',
];
const rankLabels = '2 3 4 5 6 7 8 9 10 J Q K A'.split(' ');

function shuffle(cards) {
  const shuffled = [...cards];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function compare(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

const cardRanks = new Map(deck.map(card => [card, ranks.indexOf(card[0]) + 2]));

function scoreFive(cards) {
  const ordered = cards.map(card => cardRanks.get(card)).sort((a, b) => b - a);
  const counts = new Map();
  for (const rank of ordered) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  const groups = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const [first, second] = groups;
  const flush = cards.every(card => card[1] === cards[0][1]);
  let straight = 0;
  if (groups.length === 5) {
    if (ordered[0] - ordered[4] === 4) straight = ordered[0];
    if (ordered[0] === 14 && ordered[1] === 5 && ordered[4] === 2) straight = 5;
  }

  if (flush && straight) return [8, straight];
  if (first[1] === 4) return [7, first[0], second[0]];
  if (first[1] === 3 && second[1] === 2) return [6, first[0], second[0]];
  if (flush) return [5, ...ordered];
  if (straight) return [4, straight];
  if (first[1] === 3) return [3, ...groups.map(([rank]) => rank)];
  if (first[1] === 2 && second[1] === 2) return [2, ...groups.map(([rank]) => rank)];
  if (first[1] === 2) return [1, ...groups.map(([rank]) => rank)];
  return [0, ...ordered];
}

// Each five-card subset of seven is obtained by excluding a different pair.
function bestHand(cards) {
  let best;
  for (let i = 0; i < cards.length - 1; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      const five = cards.filter((_, index) => index !== i && index !== j);
      const score = scoreFive(five);
      if (!best || compare(score, best.score) > 0) best = { cards: five, score };
    }
  }
  return best;
}

function dealCards(count, fixedBoard = []) {
  const available = shuffle(deck.filter(card => !fixedBoard.includes(card)));
  const board = [...fixedBoard, ...available.splice(0, 5 - fixedBoard.length)];
  const players = Array.from({ length: count }, (_, index) => {
    const cards = available.splice(0, 2);
    return { id: index + 1, cards, best: bestHand([...board, ...cards]) };
  });
  const ranked = [...players].sort((a, b) => compare(b.best.score, a.best.score));
  const winners = ranked.filter(player => compare(player.best.score, ranked[0].best.score) === 0);
  return { board, players, ranked, winners };
}

function challengeDeal(count) {
  // Give close showdowns and split pots their own chances of appearing.
  const scenario = randomInt(6);
  for (let attempt = 0; attempt < 220; attempt++) {
    let board = [];
    if (scenario === 0) {
      const suit = suits[randomInt(4)];
      const hand = randomInt(2) === 0 ? 'TJQKA' : '9JQKA';
      board = shuffle([...hand].map(rank => rank + suit));
    }
    const deal = dealCards(count, board);
    const [top, next] = deal.ranked.map(player => player.best.score);
    const tied = deal.winners.length > 1;
    if (scenario === 0 && deal.winners.length === count) return deal;
    if (scenario === 1 && tied && deal.winners.length < count) return deal;
    if (scenario === 2 && !tied && top[0] === next[0] && top[1] === next[1]) return deal;
    if (scenario === 3 && !tied && top[0] === 4 && next[0] === 4) return deal;
    if (scenario === 4 && !tied && top[0] === 5 && next[0] === 5) return deal;
    if (scenario === 5 && !tied && top[0] === 6 && next[0] === 6) return deal;
  }
  // Preserve the difficulty even when a rarer showdown was not sampled.
  const suit = suits[randomInt(4)];
  return dealCards(count, shuffle([...'TJQKA'].map(rank => rank + suit)));
}

const tiebreakLabels = [
  [], ['Ранг пары'], ['Старшая пара', 'Младшая пара'], ['Ранг тройки'],
  ['Верхняя карта стрита'], [], ['Ранг тройки', 'Ранг пары'],
  ['Ранг каре'], ['Верхняя карта стрит-флеша'],
];

function describeCategory(score) {
  return score[0] === 8 && score[1] === 14 ? 'Роял-флеш' : categories[score[0]];
}

function describeResult(deal) {
  const top = deal.ranked[0].best.score;
  if (deal.winners.length > 1) {
    const playsBoard = compare(scoreFive(deal.board), top) === 0;
    return playsBoard
      ? 'Лучшая пятёрка целиком лежит на столе. У победителей одинаковая сила руки, поэтому они делят банк.'
      : 'У победителей совпадают комбинация и все сравниваемые ранги. Масти равны по силе, поэтому банк делится.';
  }

  const runnerUp = deal.ranked[1];
  const next = runnerUp.best.score;
  if (top[0] !== next[0]) {
    return `У ближайшего соперника (игрок ${runnerUp.id}) ${describeCategory(next).toLowerCase()}. ${describeCategory(top)} стоит выше.`;
  }
  const index = top.findIndex((rank, i) => rank !== next[i]);
  const label = tiebreakLabels[top[0]][index - 1] ??
    ([0, 5].includes(top[0]) ? `Карта №${index} при сравнении сверху` : 'Кикер');
  return `${label} решает исход против игрока ${runnerUp.id}. ${rankLabels[top[index] - 2]} старше ${rankLabels[next[index] - 2]}.`;
}

function createDeal(count, mode) {
  const deal = mode === 'challenge' ? challengeDeal(count) : dealCards(count);
  return { ...deal, id: randomUUID() };
}

function publicDeal(deal) {
  return {
    id: deal.id,
    board: deal.board,
    players: deal.players.map(({ id, cards }) => ({ id, cards })),
  };
}

function gradeDeal(deal, selections) {
  const winnerIds = deal.winners.map(player => player.id);
  const correct = selections.length === winnerIds.length &&
    winnerIds.every(id => selections.some(selection => selection.id === id));

  const checks = selections.map(selection => {
    const player = deal.players.find(candidate => candidate.id === selection.id);
    const category = selection.category === undefined ? null : selection.category === player.best.score[0];
    const available = [...deal.board, ...player.cards];
    const cards = selection.cards === undefined ? null :
      selection.cards.length === 5 && new Set(selection.cards).size === 5 &&
      selection.cards.every(card => available.includes(card)) &&
      compare(scoreFive(selection.cards), player.best.score) === 0;
    return { id: player.id, category, cards };
  });

  return {
    correct, winnerIds, checks,
    explanation: describeResult(deal),
    players: deal.players.map(({ id, best }) => ({
      id, cards: best.cards, category: describeCategory(best.score),
    })),
  };
}

module.exports = { createDeal, publicDeal, gradeDeal, scoreFive, bestHand, compare };
