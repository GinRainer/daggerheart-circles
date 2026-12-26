// Окно выбора карт. Оформление по мотивам emberite/dh-emberite-tweaks (MIT, © 2026 emberite).
import { ID, getState, getConfig, syncLibrary, extraCards, usedCards } from './data.mjs';

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ''));
const cache = new Map(); // uuid -> готовая разметка карты
const pending = new Map(); // uuid -> разметка в процессе сборки
const docs = new Map(); // uuid -> загружаемый пачкой документ
let indexes; // Promise загрузки индексов
let indexesReady = false;

export function refreshCards() {
  foundry.applications.instances.forEach(a => a instanceof CardsWindow && a.render());
}

/** Foundry читает список стилей из module.json только при запуске, поэтому подключаем файл и сами. */
function loadStyles() {
  if (document.getElementById('dhcpc-styles')) return;
  const link = document.createElement('link');
  link.id = 'dhcpc-styles';
  link.rel = 'stylesheet';
  link.href = foundry.utils.getRoute(`modules/${ID}/styles/cards.css`) + '?v=0.4.0';
  link.addEventListener('error', () => ui.notifications.error('Круги Силы: не найден файл styles/cards.css в папке модуля.'));
  document.head.append(link);
}

function forget(uuid) {
  for (const map of [cache, pending, docs]) uuid ? map.delete(uuid) : map.clear();
}

export function registerCards() {
  loadStyles();
  // Старое хранилище тайных карт: нужно только для переноса (см. main.mjs).
  game.settings.register(ID, 'secrets', { scope: 'world', config: false, type: Array, default: [] });
  Hooks.on('updateItem', item => forget(item.uuid));
  Hooks.on('updateCompendium', () => forget());
}

function loadIndexes() {
  indexes ??= Promise.all(game.packs.filter(p => p.documentName === 'Item' && p.visible)
    .map(p => p.getIndex({ fields: ['system.domain', 'system.level', 'system.attribution'] })))
    .then(() => { indexesReady = true; })
    .catch(err => { indexes = null; throw err; });
  return indexes;
}

export function warmUp() {
  loadIndexes().catch(err => console.warn(`${ID} | индексы не загружены`, err));
}

/** Один запрос к серверу на компендиум вместо запроса на каждую карту. */
function loadDocs(uuids) {
  const groups = new Map();
  for (const uuid of uuids) {
    if (cache.has(uuid) || docs.has(uuid)) continue;
    const { collection, id } = foundry.utils.parseUuid(uuid) ?? {};
    if (!collection?.metadata) continue; // предмет мира уже в памяти
    if (!groups.has(collection)) groups.set(collection, []);
    groups.get(collection).push({ uuid, id });
  }
  for (const [pack, list] of groups) {
    const batch = pack.getDocuments({ _id__in: list.map(e => e.id) })
      .then(found => new Map(found.map(d => [d.id, d])))
      .catch(() => new Map());
    for (const { uuid, id } of list) docs.set(uuid, batch.then(found => found.get(id)));
  }
}

/** Та же карта, что система показывает в подсказках. */
async function cardHtml(doc) {
  try {
    const embed = await doc.system.toEmbed?.({ theme: game.system.settings?.appearance?.tooltipCardTheme });
    if (embed) return [...(embed instanceof HTMLElement ? [embed] : embed)].map(n => n.outerHTML).join('')
      .replaceAll('<img ', '<img loading="lazy" decoding="async" ');
  } catch (err) {
    console.warn(`${ID} | нет карты для ${doc.name}`, err);
  }
  return `<div class="dhcpc-fallback"><img src="${esc(doc.img)}" alt=""><strong>${esc(doc.name)}</strong></div>`;
}

function cardByUuid(uuid) {
  if (cache.has(uuid)) return Promise.resolve(cache.get(uuid));
  if (!pending.has(uuid)) pending.set(uuid, (async () => {
    const doc = await docs.get(uuid) ?? await fromUuid(uuid).catch(() => null);
    if (!doc) return '<div class="dhcpc-fallback"><strong>Предмет не найден</strong></div>';
    const html = await cardHtml(doc);
    cache.set(uuid, html);
    return html;
  })().finally(() => pending.delete(uuid)));
  return pending.get(uuid);
}

/**
 * Обычные карты доменов: только источники, разрешённые в Обозревателе Daggerheart.
 * Работает по уже загруженным индексам.
 */
function domainCardIndex() {
  const browser = game.settings.get(CONFIG.DH.id, CONFIG.DH.SETTINGS.gameSettings.CompendiumBrowserSettings);
  const config = getConfig();
  const libraries = new Set(config.libraries);
  const secret = new Set(config.secrets.map(s => s.uuid));
  return game.packs.filter(p => p.documentName === 'Item' && p.visible && !libraries.has(p.collection))
    .flatMap(pack => [...pack.index].filter(e => e.type === 'domainCard' && !secret.has(e.uuid)
      && !browser.isEntryExcluded({ system: e.system ?? {}, pack: pack.collection })));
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

  #faces = []; // отложенная отрисовка карт
  #uuids = []; // карты текущей вкладки для фоновой подготовки
  #observer;
  #run = 0; // номер отрисовки: старая фоновая подготовка останавливается

  constructor(actor, tab = 'domain') {
    super({ id: `dhcp-cards-${actor.id}` });
    this.actor = actor;
    this.tab = tab;
  }

  _onFirstRender() {
    this.actor.apps[this.id] = this;
    document.body.classList.add('dhcpc-open');
    this.#sync();
  }

  /** Подхватываем предметы, добавленные в библиотеку после сохранения настроек. */
  async #sync() {
    if (!game.user.isGM) return;
    const config = getConfig();
    const synced = await syncLibrary(config);
    if (JSON.stringify(synced.secrets) !== JSON.stringify(config.secrets)) await game.settings.set(ID, 'config', synced);
  }

  _onClose() {
    delete this.actor.apps[this.id];
    this.#observer?.disconnect();
    this.#run++;
    if (![...foundry.applications.instances.values()].some(a => a !== this && a instanceof CardsWindow)) {
      document.body.classList.remove('dhcpc-open');
    }
  }

  async _renderHTML() {
    this.#faces = [];
    this.#uuids = [];
    const tabs = [['domain', 'Карты доменов'], ['secret', 'Тайные карты']].map(([id, label]) =>
      `<button type="button" class="dhcpc-tab ${this.tab === id ? 'current' : ''}" data-action="section" data-section="${id}">${label}</button>`
    ).join('');
    const [hint, body] = this.tab === 'domain' ? this.#domain() : this.#secret();
    return `<div class="dhcpc">
      <nav><small>Круги Силы</small><strong>${esc(this.actor.name)}</strong>${tabs}</nav>
      <main><header><div><h1>${this.tab === 'domain' ? 'Карты доменов' : 'Тайные карты'}</h1><p>${hint}</p></div>
        <button type="button" class="dhcpc-btn" data-action="shut" aria-label="Закрыть"><i class="fa-solid fa-xmark"></i></button></header>
      <section>${body}</section></main></div>`;
  }

  #domain() {
    const cls = this.actor.items.filter(i => i.type === 'class');
    const domains = [...new Set(cls.flatMap(c => c.system.domains ?? []))];
    if (!domains.length) return ['', '<p>Сначала выберите класс персонажа.</p>'];
    // Окно показываем сразу, карты дорисуются после загрузки индексов.
    if (!indexesReady) {
      loadIndexes().then(() => this.render(), () => ui.notifications.error('Круги Силы: не удалось загрузить компендиумы.'));
      return ['', '<p>Загрузка карт…</p>'];
    }
    const index = domainCardIndex();
    const level = this.actor.system.levelData.level.current;
    const left = this.#left();
    const config = CONFIG.DH.DOMAIN.allDomains();
    const owned = new Set(this.actor.items.filter(i => i.type === 'domainCard').map(i => i.name));
    const columns = domains.map(domain => {
      const seen = new Set();
      const cards = index
        .filter(e => e.system?.domain === domain && e.system.level <= level && !seen.has(e.name) && seen.add(e.name))
        .sort((a, b) => a.system.level - b.system.level || a.name.localeCompare(b.name));
      const html = cards.map(e => this.#pick(this.#face(e.uuid), {
        selected: owned.has(e.name), glow: config[domain]?.color,
        buttons: !owned.has(e.name) && left > 0 ? this.#button('take', e.uuid, 'Взять') : ''
      }));
      return `<div class="dhcpc-domain" style="--domain-color:${esc(config[domain]?.color ?? '#555')}">
        <h2><img src="${esc(config[domain]?.src)}" alt="">${esc(game.i18n.localize(config[domain]?.label ?? domain))}</h2>
        <div class="dhcpc-grid">${html.join('') || '<p>Нет карт в разрешённых источниках.</p>'}</div></div>`;
    });
    return [`Осталось дополнительных карт: ${left}. Отмеченные уже на листе.`, `<div class="dhcpc-cols">${columns.join('')}</div>`];
  }

  #secret() {
    const revealed = this.actor.getFlag(ID, 'revealed') ?? {};
    const owned = new Set(this.actor.items.map(i => i.getFlag(ID, 'secret')).filter(Boolean));
    const cards = getConfig().secrets.map(s => {
      const open = revealed[s.id];
      const back = `<div class="dhcpc-back"><span>ᛉ</span><strong>${esc(s.title || 'Неизвестная тайна')}</strong><p>${esc(s.teaser)}</p></div>`;
      // Скрытую карту игроку не отрисовываем: в разметке только намёк.
      const face = open ? this.#face(null, () => cardHtml(new CONFIG.Item.documentClass(foundry.utils.deepClone(open))))
        : game.user.isGM ? this.#face(s.uuid) : back;
      let buttons = '';
      if (open && !owned.has(s.id)) buttons += this.#button('claim', s.id, 'Взять на лист');
      if (game.user.isGM) {
        buttons += open ? this.#button('hide', s.id, 'Скрыть') : this.#button('reveal', s.id, 'Раскрыть этому герою');
        if (!s.library) buttons += this.#button('remove', s.id, 'Убрать из списка');
      }
      const note = (open || game.user.isGM) ? [s.title, s.teaser].filter(Boolean).join('. ') : '';
      return this.#pick(face, { selected: owned.has(s.id), buttons, note });
    });
    let add = '';
    if (game.user.isGM) {
      const options = game.items.map(i => [i.uuid, i.name]).sort((a, b) => a[1].localeCompare(b[1]));
      if (options.length) add = `<div class="dhcpc-add"><select name="uuid" aria-label="Предмет">${options
        .map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('')}</select>
        <input name="hint" placeholder="Художественное описание с намёком">
        <button type="button" class="dhcpc-btn" data-action="add">Добавить тайную карту</button></div>`;
    }
    return ['Карту раскрывает только Мастер.',
      `${add}<div class="dhcpc-grid wide">${cards.join('') || '<p>Тайных карт пока нет.</p>'}</div>`];
  }

  #face(uuid, load) {
    if (uuid) this.#uuids.push(uuid);
    const i = this.#faces.push({ uuid, load: load ?? (() => cardByUuid(uuid)) }) - 1;
    return `<div class="dhcpc-wait" data-face="${i}"></div>`;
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
    const section = content.querySelector('section');

    this.#observer?.disconnect();
    const faces = this.#faces;
    loadDocs(this.#uuids);
    const fill = (target, card) => { if (target.isConnected) target.outerHTML = card; };
    this.#observer = new IntersectionObserver((entries, observer) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        faces[target.dataset.face].load().then(card => fill(target, card));
      }
    }, { root: section, rootMargin: '600px' });
    content.querySelectorAll('[data-face]').forEach(el => {
      const ready = cache.get(faces[el.dataset.face].uuid);
      if (ready) fill(el, ready);
      else this.#observer.observe(el);
    });
    if (tab === this.tab) section.scrollTop = top;
    this.#prepare(this.#uuids, ++this.#run);
  }

  /** Собирает карты по одной в фоне, чтобы при прокрутке они были уже готовы. */
  async #prepare(uuids, run) {
    for (const uuid of uuids) {
      if (run !== this.#run) return;
      if (cache.has(uuid)) continue;
      await cardByUuid(uuid).catch(() => null);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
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
    const teaser = this.element.querySelector('[name="hint"]').value.trim();
    const config = getConfig();
    if (!uuid || config.secrets.some(s => s.uuid === uuid)) return;
    config.secrets.push({ id: foundry.utils.randomID(), uuid, title: '', teaser });
    await game.settings.set(ID, 'config', config);
  }

  static async onReveal(event, target) {
    if (!game.user.isGM) return;
    const secret = getConfig().secrets.find(s => s.id === target.dataset.key);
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
    const config = getConfig();
    config.secrets = config.secrets.filter(s => s.id !== target.dataset.key);
    await game.settings.set(ID, 'config', config);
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
