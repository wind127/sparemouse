const tools = [
  { name: 'Branch',   category: 'Code',   price: 8,  use: 'Review code',         color: 'blue' },
  { name: 'Swatch',   category: 'Design', price: 9,  use: 'Build color palettes', color: 'coral' },
  { name: 'Snippet',  category: 'Code',   price: 10, use: 'Save snippets',       color: 'mint' },
  { name: 'Orbit',    category: 'Design', price: 24, use: 'Prototype flows',     color: 'gold' },
  { name: 'Glyph',    category: 'Design', price: 6,  use: 'Draw SVG icons',      color: 'blue' },
  { name: 'Stacklet', category: 'Design', price: 12, use: 'Create mockups',      color: 'mint' },
];
const colors = {
  blue:  ['#dee7ff', '#6382fc'],
  coral: ['#ffe0da', '#ff725b'],
  mint:  ['#cbf5eb', '#15ba96'],
  gold:  ['#fff1c8', '#f89a3c'],
};
const categories = document.querySelectorAll('.categories button');
const budget = document.querySelector('.budget');
const [prev, next] = document.querySelectorAll('.paging button');
const catalog = document.querySelector('.catalog');
const table = document.querySelector('tbody');
const shortlist = new Set();
let category = 'All tools';
let page = 0;

function artwork({ name, color }, mini = false) {
  const [paper, accent] = colors[color];
  const icon = `<use href="#${name.toLowerCase()}" x="65" width="150" height="120"/>`;
  const details = `<g fill="currentColor">
    <use href="#spark" x="45" y="40"/><use href="#spark" x="222" y="78"/>
    <circle cx="232" cy="33" r="4"/><circle cx="64" cy="92" r="4"/>
  </g>`;
  return `<svg class="picture" aria-hidden="true" viewBox="${mini ? '65 0 150 120' : '0 0 280 120'}"
    style="--paper:${paper};--accent:${accent}">${mini ? '' : details}${icon}</svg>`;
}

function renderCatalog() {
  const filtered = tools.filter(tool =>
    (category === 'All tools' || category === tool.category) &&
    (budget.ariaPressed !== 'true' || tool.price < 15)
  );
  const pages = Math.ceil(filtered.length / 3);
  document.querySelector('.paging span').textContent = `${page + 1} / ${pages}`;
  prev.disabled = page === 0;
  next.disabled = page + 1 >= pages;
  catalog.replaceChildren();
  for (const tool of filtered.slice(page * 3, page * 3 + 3)) {
    const { name, price, use } = tool;
    const saved = shortlist.has(tool);
    const card = document.createElement('article');
    card.setAttribute('aria-label', `${name}, $${price} per month, ${use}`);
    card.innerHTML = `${artwork(tool)}
      <div class="details">
        <h3>${name}</h3>
        <p>${use}</p>
        <div class="cost">
          <span class="price">$${price}<small>/mo</small></span>
          <button ${saved ? 'disabled' : ''} aria-label="${saved ? 'Added' : 'Add'} ${name}">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="${saved ? 'm4 12 5 5L20 6' : 'M12 4v16M4 12h16'}"/>
            </svg>
            ${saved ? 'Added' : 'Add'}
          </button>
        </div>
      </div>`;
    card.querySelector('button').onclick = () => add(tool);
    catalog.append(card);
  }
}

function refresh() {
  const total = [...shortlist].reduce((sum, tool) => sum + tool.price, 0);
  document.querySelector('#count').textContent = shortlist.size;
  document.querySelector('.total').hidden = !shortlist.size;
  document.querySelector('.total strong').textContent = `$${total}`;
  document.querySelector('.empty').hidden = !!shortlist.size;
  renderCatalog();
}

function add(tool) {
  if (shortlist.has(tool)) return;
  shortlist.add(tool);
  const { name, price } = tool;
  const row = table.insertRow();
  row.setAttribute('aria-label', `${name}, $${price} per month`);
  row.innerHTML = `<td><div class="tool">${artwork(tool, true)}${name}</div></td>
    <td>$${price}</td>
    <td><input aria-label="Use case for ${name}" placeholder="Add a note" maxlength="100" autocomplete="off"></td>
    <td><button aria-label="Remove ${name}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
    </button></td>`;
  const input = row.querySelector('input');
  input.onkeydown = event => {
    if (!event.isComposing && event.key === 'Enter') input.blur();
  };
  row.querySelector('button').onclick = () => {
    shortlist.delete(tool);
    row.remove();
    refresh();
  };
  refresh();
}

for (const button of categories) {
  button.onclick = () => {
    category = button.textContent;
    for (const tab of categories) tab.ariaPressed = String(tab === button);
    page = 0;
    renderCatalog();
  };
}
budget.onclick = () => {
  budget.ariaPressed = String(budget.ariaPressed !== 'true');
  page = 0;
  renderCatalog();
};
prev.onclick = () => { page--; renderCatalog(); };
next.onclick = () => { page++; renderCatalog(); };
renderCatalog();
