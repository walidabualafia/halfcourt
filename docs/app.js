import { evaluate } from './engine.js';

const byId = (id) => document.getElementById(id);
const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const editor = byId('scenario');
const choices = document.querySelectorAll('[data-min]');
const buttons = [];
const signed = (n) => (n > 0 ? '+' : '') + n.toFixed(1);
let sample,
  week,
  custom = false;

function cell(type, content, parent) {
  const element = document.createElement('div');
  element.className = 'hc-' + type;
  element.textContent = content;
  parent.append(element);
  return element;
}

function render() {
  const result = evaluate(week);
  const hold = result.rows[0];
  byId('hc-pick').textContent = result.action + ' ' + result.recommended;
  byId('hc-gain').textContent =
    result.action === 'Keep'
      ? 'Save your waiver move'
      : 'Drop ' + hold.name + ' · ' + signed(result.gain) + ' weekly points';
  byId('hc-margin').textContent = signed(result.projectedMargin) + ' pts';
  byId('hc-before').textContent = 'Holding ' + hold.name + ' ' + signed(result.holdMargin);
  byId('hc-info').textContent =
    'Other starters fixed · ' + signed(week.margin) + ' pts before this slot';
  document.querySelector('.hc-tag').textContent = custom ? 'Custom week' : 'Sample week';
  document.querySelector('.hc-roles').hidden = custom;
  byId('hc-role').textContent = hold.name + ' · ' + hold.minutes + ' min';
  byId('hc-rate').textContent = week.players[0].rate + ' fantasy points per minute';
  choices.forEach((b) =>
    b.setAttribute('aria-pressed', String(Number(b.dataset.min) === hold.minutes)),
  );
  buttons.forEach((b, i) => {
    const state = week.open[i] ? 'Open' : 'Full';
    b.lastElementChild.textContent = state;
    b.setAttribute('aria-pressed', String(week.open[i]));
    b.setAttribute('aria-label', labels[i] + ' utility slot ' + state + '. Toggle availability');
  });
  const board = byId('hc-results');
  board.replaceChildren();
  for (const player of result.rows) {
    const row = cell('grid hc-row', '', board);
    const left = cell('left', '', row);
    const highlight = player.name === result.recommended ? ' hc-best' : '';
    cell('person' + highlight, player.name, left);
    cell(
      'note',
      (player === hold ? 'Roster' : 'Waivers') +
        ' · ' +
        player.minutes +
        ' min · ' +
        player.perGame +
        ' FP/G',
      left,
    );
    labels.forEach((label, day) => {
      const game = player.games.includes(day);
      const type = !game ? 'off' : week.open[day] ? 'play' : 'miss';
      const mark = cell(type, game ? player.perGame : '—', row);
      mark.setAttribute(
        'aria-label',
        label +
          ' ' +
          (game ? (week.open[day] ? player.perGame + ' points' : 'benched') : 'no game'),
      );
    });
    const right = cell('right', '', row);
    cell('total' + highlight, player.total.toFixed(1), right);
    cell('note', player.starts + '/' + player.games.length + ' starts', right);
  }
  editor.value = JSON.stringify(week, null, 2);
  byId('status').textContent = '';
}

async function start() {
  sample = await (await fetch('./example.json')).json();
  week = structuredClone(sample);
  const days = byId('hc-days');
  labels.forEach((day, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hc-day';
    button.append(document.createElement('strong'), document.createElement('span'));
    button.firstElementChild.textContent = day;
    button.onclick = () => {
      week.open[i] = !week.open[i];
      render();
    };
    days.insertBefore(button, days.lastElementChild);
    buttons.push(button);
  });
  choices.forEach((b) => {
    b.onclick = () => {
      week.players[0].minutes = Number(b.dataset.min);
      render();
    };
  });
  byId('apply').onclick = () => {
    try {
      const candidate = JSON.parse(editor.value);
      evaluate(candidate);
      week = candidate;
      custom = true;
      render();
    } catch (err) {
      byId('status').textContent = err.message;
    }
  };
  byId('reset').onclick = () => {
    week = structuredClone(sample);
    custom = false;
    render();
  };
  render();
}
start().catch(() => {
  byId('status').textContent = 'Unable to load the sample. Serve this folder over HTTP and reload.';
});
