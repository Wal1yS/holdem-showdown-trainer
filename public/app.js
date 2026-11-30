'use strict';

const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const categories = [
  'Старшая карта', 'Пара', 'Две пары', 'Тройка', 'Стрит', 'Флеш',
  'Фулл-хаус', 'Каре', 'Стрит-флеш / роял-флеш',
];
const suits = {
  s: ['♠', 'пики'], h: ['♥', 'червы'], d: ['♦', 'бубны'], c: ['♣', 'трефы'],
};
const modes = { random: 'Случайный', challenge: 'Сложный' };
const storageKey = 'holdem-showdown-stats-v1';
const handGuide = [
  ['Роял-флеш', 'Стрит-флеш от десятки до туза. Самая сильная рука.', 'Ts Js Qs Ks As'],
  ['Стрит-флеш', 'Пять карт подряд одной масти. Из двух стрит-флешей побеждает тот, у которого выше верхняя карта.', '5h 6h 7h 8h 9h'],
  ['Каре', 'Четыре карты одного ранга. При равном каре решает пятая карта — кикер.', 'Qh Qc Qd Qs Ah'],
  ['Фулл-хаус', 'Тройка и пара. Сначала сравнивают ранг тройки, затем ранг пары.', 'Kh Kc Kd 7s 7d'],
  ['Флеш', 'Пять карт одной масти. Сравнивают старшие карты по очереди, от первой до пятой.', 'Ad Jd 8d 5d 2d'],
  ['Стрит', 'Пять карт подряд. Побеждает стрит с более высокой верхней картой. Туз может стоять внизу стрита A–2–3–4–5.', '5h 6d 7c 8s 9h'],
  ['Тройка', 'Три карты одного ранга. При равных тройках сравнивают два кикера, начиная со старшего.', '9h 9d 9c Ks 5h'],
  ['Две пары', 'Две карты одного ранга и две другого. Сначала сравнивают старшие пары, затем младшие пары, затем кикер.', 'Js Jh 4d 4c As'],
  ['Пара', 'Две карты одного ранга. При равных парах сравнивают три кикера по убыванию.', '8s 8h Ad Qc 3c'],
  ['Старшая карта', 'Если ни одна комбинация выше не собрана, сравнивают карты по убыванию до первого различия.', 'As Jd 9h 6c 3s'],
];
const picks = new Map();
let stopBoardMotion = () => {};
let active = null;
let result = null;
let busy = false;
let startedAt = null;
let frozenTime = null;
let stats = {};

try {
  stats = JSON.parse(localStorage.getItem(storageKey)) ?? {};
} catch {
  // The current session still works with browser storage disabled.
}

function node(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

function cardName(card) {
  const rank = { T: '10', J: 'валет', Q: 'дама', K: 'король', A: 'туз' }[card[0]] ?? card[0];
  return `${rank}, ${suits[card[1]][1]}`;
}

function cardView(card) {
  if (!card) return node('span', 'card card-back');
  const [rank, suit] = card;
  const face = node('span', `card${'hd'.includes(suit) ? ' is-red' : ''}`);
  face.setAttribute('role', 'img');
  face.setAttribute('aria-label', cardName(card));
  face.append(node('span', 'rank', rank === 'T' ? '10' : rank), node('span', 'pip', suits[suit][0]));
  return face;
}

function cardsView(cards, className) {
  const row = node('span', className);
  row.append(...cards.map(cardView));
  return row;
}

function renderBoard() {
  stopBoardMotion();
  const slots = (active?.board ?? Array(5).fill(null)).map(card => {
    const slot = node('span', 'board-slot');
    const face = cardView(card);
    if (card) face.classList.add('board-card');
    slot.append(face);
    return slot;
  });
  elements.board.replaceChildren(...slots);
  if (active) stopBoardMotion = enableBoardMotion(slots);
  elements['active-mode'].textContent = active ? modes[active.mode] : '';
  elements['felt-footer'].textContent = active ? `${active.players.length} за столом · Шоудаун` : 'Подготовка раздачи';
}

function enableBoardMotion(slots) {
  const board = elements.board;
  const table = board.closest('.felt');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let card = null;
  let frame = 0;
  let lastTime = 0;

  function constrain(x, y, angle, scale) {
    const { bounds, rect } = card;
    const radians = angle * Math.PI / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));
    const halfWidth = scale * (rect.width * cos + rect.height * sin) / 2;
    const halfHeight = scale * (rect.width * sin + rect.height * cos) / 2;
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const inset = 9;
    return {
      x: Math.max(bounds.left + inset + halfWidth - centerX, Math.min(x, bounds.right - inset - halfWidth - centerX)),
      y: Math.max(bounds.top + inset + halfHeight - centerY, Math.min(y, bounds.bottom - inset - halfHeight - centerY)),
    };
  }

  function draw() {
    const lift = card.pointer === null ? 1 : 1.07;
    const position = constrain(card.x, card.y, card.angle, lift);
    if (position.x !== card.x) card.vx = 0;
    if (position.y !== card.y) card.vy = 0;
    Object.assign(card, position);
    card.face.style.transform = `translate3d(${card.x}px, ${card.y}px, 0) rotate(${card.angle}deg) scale(${lift})`;
  }

  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    lastTime = 0;
    if (!card) return;
    const { face, pointer } = card;
    card = null;
    if (pointer !== null && face.hasPointerCapture(pointer)) face.releasePointerCapture(pointer);
    face.classList.remove('is-moving', 'is-grabbed');
    face.style.removeProperty('transform');
  }

  function animate(now) {
    const dt = lastTime ? Math.min((now - lastTime) / (1000 / 60), 1.5) : 1;
    lastTime = now;
    const held = card.pointer !== null;
    const spring = held ? 0.42 : 0.13;
    const damping = (held ? 0.66 : 0.76) ** dt;
    const target = held ? card.target : { x: 0, y: 0 };
    card.vx = (card.vx + (target.x - card.x) * spring * dt) * damping;
    card.vy = (card.vy + (target.y - card.y) * spring * dt) * damping;
    card.x += card.vx * dt;
    card.y += card.vy * dt;
    const tilt = held ? Math.max(-14, Math.min(14, card.vx * 0.7 - card.vy * 0.16)) : 0;
    card.spin = (card.spin + (tilt - card.angle) * 0.24 * dt) * 0.74 ** dt;
    card.angle += card.spin * dt;
    draw();
    const moving = [card.x, card.y, card.vx, card.vy, card.angle, card.spin].some(value => Math.abs(value) > 0.15);
    if (held || moving) frame = requestAnimationFrame(animate);
    else reset();
  }

  for (const slot of slots) {
    const face = slot.firstElementChild;
    face.addEventListener('pointerdown', event => {
      if (event.button !== 0 || (card && card.pointer !== null)) return;
      event.preventDefault();
      if (card?.face !== face) {
        reset();
        card = {
          face, rect: slot.getBoundingClientRect(), bounds: table.getBoundingClientRect(),
          x: 0, y: 0, vx: 0, vy: 0, angle: 0, spin: 0,
        };
      }
      card.pointer = event.pointerId;
      card.startX = event.clientX - card.x;
      card.startY = event.clientY - card.y;
      card.target = { x: card.x, y: card.y };
      face.setPointerCapture(event.pointerId);
      face.classList.add('is-moving', 'is-grabbed');
      draw();
      if (!reducedMotion.matches && !frame) frame = requestAnimationFrame(animate);
    }, options);
  }

  board.addEventListener('pointermove', event => {
    if (event.pointerId !== card?.pointer) return;
    card.target = constrain(event.clientX - card.startX, event.clientY - card.startY, 0, 1.07);
    if (reducedMotion.matches) {
      Object.assign(card, card.target);
      draw();
    }
  }, options);

  const release = event => {
    if (event.pointerId !== card?.pointer) return;
    card.face.classList.remove('is-grabbed');
    card.pointer = null;
    if (reducedMotion.matches) reset();
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    board.addEventListener(event, release, options);
  }
  window.addEventListener('resize', reset, options);
  window.addEventListener('scroll', reset, options);
  reducedMotion.addEventListener('change', reset, options);
  return () => {
    listeners.abort();
    reset();
  };
}

function renderPlayers(focusId) {
  elements.players.replaceChildren();
  for (const player of active?.players ?? []) {
    const chosen = picks.has(player.id);
    const winner = result?.winnerIds.includes(player.id);
    const button = node('button', 'player');
    button.type = 'button';
    button.disabled = Boolean(result);
    button.setAttribute('aria-pressed', String(chosen));
    button.setAttribute('aria-label', `Игрок ${player.id}. ${player.cards.map(cardName).join('. ')}`);
    button.classList.toggle('winner', Boolean(winner));
    button.classList.toggle('missed', Boolean(result && chosen && !winner));
    const heading = node('span', 'player-head');
    const mark = node('span', 'player-check', result && chosen && !winner ? '×' : winner || chosen ? '✓' : '');
    mark.setAttribute('aria-hidden', 'true');
    heading.append(node('span', '', `Игрок ${player.id}`), mark);
    button.append(heading, cardsView(player.cards, 'hole-cards'));
    if (result) {
      const { category } = result.players.find(hand => hand.id === player.id);
      button.append(node('span', 'player-result', winner ? `Победитель · ${category}` : category));
      button.setAttribute('aria-label', `${button.getAttribute('aria-label')}. ${winner ? 'Победитель. ' : ''}${category}`);
    }
    button.addEventListener('click', () => {
      if (busy) return;
      if (picks.has(player.id)) picks.delete(player.id);
      else picks.set(player.id, { id: player.id, cards: new Set() });
      renderPlayers(player.id);
      renderDetails();
      updateControls();
    });
    elements.players.append(button);
    if (focusId === player.id) button.focus({ preventScroll: true });
  }
}

function sortedPicks() {
  return [...picks.values()].sort((a, b) => a.id - b.id);
}

function renderDetails() {
  const details = elements.details;
  const selections = sortedPicks();
  elements['selected-players'].replaceChildren(
    ...selections.map(({ id }) => node('span', 'chip', `Игрок ${id}`)),
  );
  details.hidden = selections.length === 0;
  if (details.hidden) details.open = false;
  elements['answer-details'].replaceChildren();

  for (const selection of selections) {
    const player = active.players.find(({ id }) => id === selection.id);
    const group = node('section', 'player-details');
    const select = node('select');
    select.add(new Option('Пропустить', ''));
    categories.forEach((name, index) => select.add(new Option(name, String(index))));
    select.value = selection.category ?? '';
    select.addEventListener('change', () => {
      selection.category = select.value === '' ? undefined : Number(select.value);
    });
    const label = node('label', '', 'Комбинация');
    label.append(select);
    const caption = node('p', 'pick-caption');
    const row = node('div', 'pick-cards');
    const allCards = [...active.board, ...player.cards];
    const buttons = allCards.map((card, index) => {
      const button = node('button', `card-pick${index === 5 ? ' pocket-start' : ''}`);
      button.type = 'button';
      button.setAttribute('aria-label', `${index < 5 ? 'Стол' : 'Рука'}. ${cardName(card)}`);
      button.append(cardView(card));
      button.addEventListener('click', () => {
        if (busy) return;
        if (selection.cards.has(card)) selection.cards.delete(card);
        else if (selection.cards.size < 5) selection.cards.add(card);
        updateCards();
      });
      return button;
    });

    function updateCards() {
      caption.textContent = `Лучшая пятёрка · ${selection.cards.size}/5`;
      buttons.forEach((button, index) => {
        const selected = selection.cards.has(allCards[index]);
        button.setAttribute('aria-pressed', String(selected));
        button.disabled = !selected && selection.cards.size === 5;
      });
    }

    updateCards();
    row.append(...buttons);
    group.append(node('h3', '', `Игрок ${player.id}`), label, caption, row);
    elements['answer-details'].append(group);
  }
}

function renderResult() {
  const { correct, winnerIds, explanation, players, checks } = result;
  const ids = [...winnerIds].sort((a, b) => a - b);
  const names = ids.length === 1 ? `Победил игрок ${ids[0]}.` : `Банк делят игроки ${ids.join(', ')}.`;
  const title = node('strong', correct ? 'verdict' : 'verdict wrong', correct ? 'Верно!' : 'Победители определены неверно');
  elements.result.replaceChildren(title, node('p', '', names), node('p', 'muted', explanation));

  for (const id of ids) {
    const hand = players.find(player => player.id === id);
    const block = node('div', 'result-hand');
    block.append(node('strong', '', `Игрок ${id} · ${hand.category}`), cardsView(hand.cards, 'result-cards'));
    elements.result.append(block);
  }

  for (const check of checks) {
    const messages = [];
    if (check.category !== null) messages.push(check.category ? 'комбинация верная' : 'комбинация неверная');
    if (check.cards !== null) messages.push(check.cards ? 'пятёрка верная' : 'пятёрка неверная');
    if (messages.length) {
      elements.result.append(node('p', 'detail-check muted', `Игрок ${check.id} · ${messages.join(' · ')}`));
    }
  }
}

function clockTime(ms) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
}

function statTime(ms) {
  if (ms >= 60_000) return clockTime(ms);
  return `${(ms / 1000).toFixed(1).replace('.', ',')} с`;
}

function elapsed() {
  return frozenTime ?? (startedAt === null ? 0 : performance.now() - startedAt);
}

function updateTimer() {
  elements.timer.textContent = clockTime(elapsed());
}

function recordAttempt(mode, correct, ms) {
  const summary = stats[mode] ?? { attempts: 0, correct: 0, time: 0, fastest: null, recent: [] };
  summary.attempts++;
  if (correct) {
    summary.correct++;
    summary.time += ms;
    summary.fastest = Math.min(summary.fastest ?? ms, ms);
  }
  summary.recent.unshift({ correct, ms });
  summary.recent = summary.recent.slice(0, 5);
  stats[mode] = summary;
  try {
    localStorage.setItem(storageKey, JSON.stringify(stats));
  } catch {
    // Keep progress in memory when persistent storage is unavailable.
  }
}

function renderStats() {
  const mode = active?.mode ?? elements.mode.value;
  const summary = stats[mode];
  elements['stats-mode'].textContent = modes[mode];
  elements.accuracy.textContent = summary?.attempts ? `${Math.round(summary.correct / summary.attempts * 100)}%` : '—';
  elements.average.textContent = summary?.correct ? statTime(summary.time / summary.correct) : '—';
  elements.record.textContent = summary?.correct ? statTime(summary.fastest) : '—';
  const attempts = summary?.attempts ? ` · Верных ${summary.correct} из ${summary.attempts}` : '';
  elements['stats-caption'].textContent = `* Время верных ответов${attempts}`;
  elements.history.replaceChildren(...(summary?.recent ?? []).map(({ correct, ms }) => {
    const row = node('li');
    const icon = node('span', correct ? 'correct' : 'incorrect', correct ? '✓' : '×');
    icon.setAttribute('aria-hidden', 'true');
    row.append(icon, node('span', '', correct ? 'Верно' : 'Ошибка'), node('span', '', statTime(ms)));
    return row;
  }));
}

function updateControls() {
  elements['mode-toggle'].disabled = busy;
  elements['mode-name'].textContent = modes[elements.mode.value];
  for (const choice of elements['mode-options'].querySelectorAll('[data-mode]')) {
    choice.setAttribute('aria-pressed', String(choice.dataset.mode === elements.mode.value));
  }
  elements.count.disabled = busy;
  elements['new-deal'].disabled = busy;
  elements['answer-body'].hidden = Boolean(result);
  elements.result.hidden = !result;
  elements.check.disabled = busy || (!result && picks.size === 0);
  elements.check.textContent = result ? 'Следующая раздача' : 'Проверить ответ';
  elements['player-hint'].textContent = result ? 'Итог вскрытия' : 'Отметь всех с лучшей рукой';
}

async function post(url, data) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error);
  return payload;
}

function showError(error) {
  elements.error.textContent = error instanceof TypeError ?
    'Нет связи с сервером. Проверь, запущен ли он, и попробуй снова.' : error.message;
  elements.error.hidden = false;
}

async function newDeal() {
  if (busy) return;
  const mode = elements.mode.value;
  const count = Number(elements.count.value);
  busy = true;
  elements.error.hidden = true;
  updateControls();
  try {
    const deal = await post('/api/deals', { mode, count });
    active = { ...deal, mode };
    result = null;
    picks.clear();
    frozenTime = null;
    renderBoard();
    renderPlayers();
    renderDetails();
    renderStats();
    startedAt = performance.now();
    updateTimer();
  } catch (error) {
    if (active) {
      elements.mode.value = active.mode;
      elements.count.value = active.players.length;
    }
    showError(error);
  } finally {
    busy = false;
    updateControls();
  }
}

async function checkAnswer() {
  if (result) return newDeal();
  if (busy || picks.size === 0) return;
  busy = true;
  frozenTime = elapsed();
  updateTimer();
  elements.error.hidden = true;
  updateControls();
  try {
    const selections = sortedPicks().map(({ id, category, cards }) => ({
      id, category, cards: cards.size ? [...cards] : undefined,
    }));
    result = await post('/api/answers', { id: active.id, selections });
    recordAttempt(active.mode, result.correct, frozenTime);
    renderPlayers();
    renderResult();
    renderStats();
  } catch (error) {
    startedAt = performance.now() - frozenTime;
    frozenTime = null;
    showError(error);
  } finally {
    busy = false;
    updateControls();
  }
}

elements.settings.addEventListener('submit', event => {
  event.preventDefault();
  newDeal();
});

function showModes(open, restoreFocus = false) {
  elements['mode-options'].hidden = !open;
  elements['mode-toggle'].setAttribute('aria-expanded', String(open));
  if (restoreFocus) elements['mode-toggle'].focus();
}

elements['mode-toggle'].addEventListener('click', () => showModes(elements['mode-options'].hidden));
elements['mode-picker'].addEventListener('keydown', event => {
  if (event.key === 'Escape' && !elements['mode-options'].hidden) {
    event.stopPropagation();
    showModes(false, true);
  }
});
elements['mode-picker'].addEventListener('focusout', event => {
  if (!elements['mode-picker'].contains(event.relatedTarget)) showModes(false);
});
document.addEventListener('pointerdown', event => {
  if (!elements['mode-picker'].contains(event.target)) showModes(false);
});
elements['mode-options'].addEventListener('click', async event => {
  const choice = event.target.closest('[data-mode]');
  if (!choice) {
    event.target.closest('.mode-question')?.focus();
    return;
  }
  showModes(false, true);
  if (choice.dataset.mode === elements.mode.value) return;
  elements.mode.value = choice.dataset.mode;
  await newDeal();
  if (document.activeElement === document.body) elements['mode-toggle'].focus({ preventScroll: true });
});

for (const [title, description, example] of handGuide) {
  const entry = node('li', 'guide-entry');
  const details = node('div', 'guide-description');
  details.append(node('h3', '', title), node('p', '', description));
  entry.append(details, cardsView(example.split(' '), 'guide-cards'));
  elements['guide-list'].append(entry);
}
elements['open-guide'].addEventListener('click', () => elements.guide.showModal());
elements.guide.addEventListener('click', event => {
  if (event.target !== elements.guide) return;
  const bounds = elements.guide.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) elements.guide.close();
});

elements.count.addEventListener('change', newDeal);
elements.check.addEventListener('click', checkAnswer);
renderBoard();
renderStats();
setInterval(updateTimer, 200);
newDeal();
