// Окно выбора карт. Оформление по мотивам emberite/dh-emberite-tweaks (MIT, © 2026 emberite).
import { ID, getState, extraCards, usedCards } from './data.mjs';

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ''));
const secrets = () => game.settings.get(ID, 'secrets');

/** Foundry читает список стилей из module.json только при запуске, поэтому подключаем файл и сами. */
function loadStyles() {
  if (document.getElementById('dhcpc-styles')) return;
  const link = document.createElement('link');
  link.id = 'dhcpc-styles';
  link.rel = 'stylesheet';
  link.href = foundry.utils.getRoute(`modules/${ID}/styles/cards.css`) + '?v=0.2.3';
  link.addEventListener('error', () => ui.notifications.error('Круги Силы: не найден файл styles/cards.css в папке модуля.'));
  document.head.append(link);
}

export function registerCards() {
  loadStyles();
  game.settings.register(ID, 'secrets', {
    scope: 'world', config: false, type: Array, default: [],
    onChange: () => foundry.applications.instances.forEach(a => a instanceof CardsWindow && a.render())
  });
}

/** Та же карта, что система показывает в подсказках. */
async function cardHtml(doc) {
  try {
    const embed = await doc.system.toEmbed?.({ theme: game.system.settings?.appearance?.tooltipCardTheme });
    if (embed) return [...(embed instanceof HTMLElement ? [embed] : embed)].map(n => n.outerHTML).join('');
  } catch (err) {
    console.warn(`${ID} | нет карты для ${doc.name}`, err);
  }
  return `<div class="dhcpc-fallback"><img src="${esc(doc.img)}" alt=""><strong>${esc(doc.name)}</strong></div>`;
}

async function domainCardDocs() {
  const docs = game.items.filter(i => i.type === 'domainCard');
  for (const pack of game.packs) {
    if (pack.documentName !== 'Item') continue;
    const index = await pack.getIndex();
    if (index.some(e => e.type === 'domainCard')) docs.push(...await pack.getDocuments({ type: 'domainCard' }));
  }
  return docs;
}

export class CardsWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    classes: ['dhcp-cards'],
    window: { frame: false, positioned: false },
    // Имя действия "tab" занято самим Foundry, поэтому вкладки переключает "section".
    actions: {
      shut: this.onShut, section: this.onSection, take: this.onTake, add: this.onAdd,
      reveal: this.onReveal, hide: this.onHide, claim: this.onClaim, remove: this.onRemove
    }
  };

  constructor(actor, tab = 'domain') {
    super({ id: `dhcp-cards-${actor.id}` });
    this.actor = actor;
    this.tab = tab;
    this.docs = null;
  }

  _onFirstRender() { this.actor.apps[this.id] = this; }
  _onClose() { delete this.actor.apps[this.id]; }

  async _renderHTML() {
    const tabs = [['domain', 'Карты доменов'], ['secret', 'Тайные карты']].map(([id, label]) =>
      `<button type="button" class="dhcpc-tab ${this.tab === id ? 'current' : ''}" data-action="section" data-section="${id}">${label}</button>`
    ).join('');
    const [hint, body] = this.tab === 'domain' ? await this.#domain() : await this.#secret();
    return `<div class="dhcpc">
      <nav><small>Круги Силы</small><strong>${esc(this.actor.name)}</strong>${tabs}</nav>
      <main><header><div><h1>${this.tab === 'domain' ? 'Карты доменов' : 'Тайные карты'}</h1><p>${hint}</p></div>
        <button type="button" class="dhcpc-btn" data-action="shut" aria-label="Закрыть"><i class="fa-solid fa-xmark"></i></button></header>
      <section>${body}</section></main></div>`;
  }

  async #domain() {
    const cls = this.actor.items.filter(i => i.type === 'class');
    const domains = [...new Set(cls.flatMap(c => c.system.domains ?? []))];
    if (!domains.length) return ['', '<p>Сначала выберите класс персонажа.</p>'];
    this.docs ??= await domainCardDocs();
    const level = this.actor.system.levelData.level.current;
    const left = this.#left();
    const config = CONFIG.DH.DOMAIN.allDomains();
    const owned = new Set(this.actor.items.filter(i => i.type === 'domainCard').map(i => i.name));
    const columns = await Promise.all(domains.map(async domain => {
      const seen = new Set();
      const cards = this.docs
        .filter(d => d.system.domain === domain && d.system.level <= level && !seen.has(d.name) && seen.add(d.name))
        .sort((a, b) => a.system.level - b.system.level || a.name.localeCompare(b.name));
      const html = await Promise.all(cards.map(async d => this.#pick(await cardHtml(d), {
        selected: owned.has(d.name), glow: config[domain]?.color,
        buttons: !owned.has(d.name) && left > 0 ? this.#button('take', d.uuid, 'Взять') : ''
      })));
      return `<div class="dhcpc-domain" style="--domain-color:${esc(config[domain]?.color ?? '#555')}">
        <h2><img src="${esc(config[domain]?.src)}" alt="">${esc(game.i18n.localize(config[domain]?.label ?? domain))}</h2>
        <div class="dhcpc-grid">${html.join('')}</div></div>`;
    }));
    return [`Осталось дополнительных карт: ${left}. Отмеченные уже на листе.`, `<div class="dhcpc-cols">${columns.join('')}</div>`];
  }

  async #secret() {
    const revealed = this.actor.getFlag(ID, 'revealed') ?? {};
    const owned = new Set(this.actor.items.map(i => i.getFlag(ID, 'secret')).filter(Boolean));
    const cards = await Promise.all(secrets().map(async s => {
      const open = revealed[s.id];
      // Скрытую карту игроку не отрисовываем: в разметке только намёк.
      const doc = open ? new CONFIG.Item.documentClass(foundry.utils.deepClone(open))
        : game.user.isGM ? await fromUuid(s.uuid) : null;
      const face = doc ? await cardHtml(doc) : `<div class="dhcpc-back"><span>ᛉ</span><p>${esc(s.hint)}</p></div>`;
      let buttons = '';
      if (open && !owned.has(s.id)) buttons += this.#button('claim', s.id, 'Взять на лист');
      if (game.user.isGM) {
        buttons += open ? this.#button('hide', s.id, 'Скрыть') : this.#button('reveal', s.id, 'Раскрыть этому герою');
        buttons += this.#button('remove', s.id, 'Убрать из списка');
      }
      return this.#pick(face, { selected: owned.has(s.id), buttons, note: doc ? s.hint : '' });
    }));
    let add = '';
    if (game.user.isGM) {
      const options = game.items.map(i => [i.uuid, i.name]);
      for (const pack of game.packs.filter(p => p.documentName === 'Item')) {
        for (const e of await pack.getIndex()) if (e.type === 'domainCard') options.push([e.uuid, e.name]);
      }
      add = `<div class="dhcpc-add"><select name="uuid" aria-label="Предмет">${options.sort((a, b) => a[1].localeCompare(b[1]))
        .map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('')}</select>
        <input name="hint" placeholder="Художественное описание с намёком">
        <button type="button" class="dhcpc-btn" data-action="add">Добавить тайную карту</button></div>`;
    }
    return ['Карту раскрывает только Мастер.',
      `${add}<div class="dhcpc-grid wide">${cards.join('') || '<p>Тайных карт пока нет.</p>'}</div>`];
  }

  #button(action, key, label) {
    return `<button type="button" class="dhcpc-btn" data-action="${action}" data-key="${esc(key)}">${label}</button>`;
  }

  // Карта, кнопки и подпись лежат в одной ячейке сетки, иначе карты встают в шахматном порядке.
  #pick(face, { selected, glow, buttons, note }) {
    return `<div class="dhcpc-cell">
      <div class="dhcpc-pick ${selected ? 'selected' : ''}" ${glow ? `style="--glow:${esc(glow)}"` : ''}>${face}
        ${selected ? '<span class="dhcpc-check"><i class="fa-solid fa-check"></i></span>' : ''}</div>
      ${buttons ? `<div class="dhcpc-actions">${buttons}</div>` : ''}
      ${note ? `<p class="dhcpc-hint">${esc(note)}</p>` : ''}</div>`;
  }

  #left() {
    return Math.max(0, extraCards(this.actor) - usedCards(this.actor));
  }

  _replaceHTML(html, content) {
    const top = content.querySelector('section')?.scrollTop ?? 0;
    const tab = content.dataset.shown;
    content.innerHTML = html;
    content.dataset.shown = this.tab;
    if (tab === this.tab) content.querySelector('section').scrollTop = top;
  }

  static onShut() { this.close(); }
  static onSection(event, target) { this.tab = target.dataset.section; this.render(); }

  async #give(data, flags) {
    delete data._id;
    foundry.utils.mergeObject(data, { flags: { [ID]: flags } });
    // Если система откажет (чужой домен, дубликат), она сама покажет причину.
    await this.actor.createEmbeddedDocuments('Item', [data]);
  }

  static async onTake(event, target) {
    const doc = await fromUuid(target.dataset.key);
    const ok = await DialogV2.confirm({ window: { title: 'Дополнительная карта' }, content: `<p>Взять «${esc(doc.name)}»?</p>` });
    if (!ok || this.busy || this.#left() < 1) return;
    this.busy = true;
    try { await this.#give(doc.toObject(), { extra: true }); } finally { this.busy = false; }
  }

  static async onClaim(event, target) {
    const key = target.dataset.key;
    const data = this.actor.getFlag(ID, `revealed.${key}`);
    if (!data || this.busy || this.actor.items.some(i => i.getFlag(ID, 'secret') === key)) return;
    this.busy = true;
    try { await this.#give(foundry.utils.deepClone(data), { secret: key }); } finally { this.busy = false; }
  }

  static async onAdd() {
    if (!game.user.isGM) return;
    const uuid = this.element.querySelector('[name="uuid"]').value;
    const hint = this.element.querySelector('[name="hint"]').value.trim();
    if (uuid) await game.settings.set(ID, 'secrets', [...secrets(), { id: foundry.utils.randomID(), uuid, hint }]);
  }

  static async onReveal(event, target) {
    if (!game.user.isGM) return;
    const secret = secrets().find(s => s.id === target.dataset.key);
    const doc = secret && await fromUuid(secret.uuid);
    if (!doc) return ui.notifications.error('Предмет этой карты не найден.');
    // Копия на персонаже: игроку не нужны права на оригинал.
    await this.actor.setFlag(ID, `revealed.${secret.id}`, doc.toObject());
  }

  static async onHide(event, target) {
    if (game.user.isGM) await this.actor.unsetFlag(ID, `revealed.${target.dataset.key}`);
  }

  static async onRemove(event, target) {
    if (!game.user.isGM) return;
    if (!await DialogV2.confirm({ window: { title: 'Тайные карты' }, content: '<p>Убрать карту из списка для всех?</p>' })) return;
    await game.settings.set(ID, 'secrets', secrets().filter(s => s.id !== target.dataset.key));
  }
}

// В окне Кругов после выбора Круга 3 даём прямой вход к картам.
Hooks.on('renderCirclesWindow', app => {
  const id = app.selected === 3 && getState(app.actor).choices[3]?.id;
  const box = app.element.querySelector('.chosen');
  if (!id || !box || box.querySelector('button')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = id === 'secret' ? 'Открыть тайные карты' : 'Выбрать карты';
  button.addEventListener('click', () => {
    app.close();
    new CardsWindow(app.actor, id === 'secret' ? 'secret' : 'domain').render({ force: true });
  });
  box.append(button);
});
