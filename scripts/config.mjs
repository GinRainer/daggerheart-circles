import { ID, LISTS, BLOCKED, getConfig, syncLibrary, domainLabel } from './data.mjs';

const { ApplicationV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ''));

export class CirclesConfig extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: 'dhcp-config', classes: ['dhcp-config'],
    position: { width: 620, height: 700 }, window: { title: 'Круги Силы: настройки', resizable: true },
    actions: { remove: this.onRemove, save: this.onSave }
  };

  async _renderHTML() {
    const d = this.draft ??= await syncLibrary(getConfig());
    const domains = Object.keys(CONFIG.DH.DOMAIN.allDomains()).map(k =>
      `<label><input type="checkbox" data-domain="${esc(k)}" ${d.domains.includes(k) ? 'checked' : ''}> ${esc(domainLabel(k))}</label>`).join('');
    const libraries = game.packs.filter(p => p.documentName === 'Item').map(p =>
      `<label><input type="checkbox" data-library="${esc(p.collection)}" ${d.libraries.includes(p.collection) ? 'checked' : ''}> ${esc(p.title)} <small>(${esc(p.collection)})</small></label>`).join('<br>');
    const lists = Object.entries(LISTS).map(([key, label]) => {
      const rows = d[key].map((r, i) => {
        // Только имя из индекса: полный предмет для списка не нужен.
        const name = fromUuidSync(r.uuid, { strict: false })?.name ?? 'Предмет не найден';
        const field = (prop, hint) => `<input type="text" data-list="${key}" data-index="${i}" data-field="${prop}" value="${esc(r[prop])}" placeholder="${hint}">`;
        const extra = key === 'heritage' ? field('race', 'Раса (пусто = любая)')
          : key === 'secrets' ? field('title', 'Название-загадка') + `<textarea data-list="${key}" data-index="${i}" data-field="teaser" placeholder="Художественное описание с намёками">${esc(r.teaser)}</textarea>` : '';
        const remove = r.library ? '<small>из библиотеки</small>'
          : `<button type="button" data-action="remove" data-list="${key}" data-index="${i}">Убрать</button>`;
        return `<li><strong>${esc(name)}</strong>${remove}${extra}</li>`;
      });
      return `<fieldset data-drop="${key}"><legend>${label}</legend><ul>${rows.join('')}</ul><p>Перетащите сюда предмет.</p></fieldset>`;
    });
    return `<fieldset><legend>Элементальные домены на выбор</legend>${domains}</fieldset>
      <fieldset><legend>Библиотеки Тайных Карт</legend><p>Все предметы отмеченных компендиумов станут тайными картами и не попадут в обычный выбор.</p>${libraries}</fieldset>
      ${lists.join('')}<button type="button" data-action="save">Сохранить</button>`;
  }

  _replaceHTML(html, content) {
    const scroll = content.scrollTop;
    content.innerHTML = html;
    content.scrollTop = scroll;
    content.querySelectorAll('[data-drop]').forEach(zone => {
      zone.addEventListener('dragover', e => e.preventDefault());
      zone.addEventListener('drop', e => this.drop(e, zone.dataset.drop));
    });
    content.querySelectorAll('[data-field]').forEach(el => el.addEventListener('input', () => {
      this.draft[el.dataset.list][el.dataset.index][el.dataset.field] = el.value;
    }));
    content.querySelectorAll('[data-domain]').forEach(el => el.addEventListener('change', () => {
      this.draft.domains = [...content.querySelectorAll('[data-domain]:checked')].map(c => c.dataset.domain);
    }));
    content.querySelectorAll('[data-library]').forEach(el => el.addEventListener('change', async () => {
      this.draft.libraries = [...content.querySelectorAll('[data-library]:checked')].map(c => c.dataset.library);
      this.draft = await syncLibrary(this.draft);
      this.render();
    }));
  }

  async drop(event, key) {
    event.preventDefault();
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    const item = data.type === 'Item' ? await fromUuid(data.uuid) : null;
    if (!item || BLOCKED.includes(item.type)) return void ui.notifications.warn('Нужен предмет: карта домена, умение и т.п. (не класс и не наследие).');
    if (this.draft[key].some(r => r.uuid === item.uuid)) return;
    this.draft[key].push(key === 'secrets' ? { id: foundry.utils.randomID(), uuid: item.uuid, title: '', teaser: '' } : { uuid: item.uuid });
    this.render();
  }

  _onClose() { this.draft = null; }

  static onRemove(event, target) {
    this.draft[target.dataset.list].splice(Number(target.dataset.index), 1);
    this.render();
  }

  static async onSave() {
    await game.settings.set(ID, 'config', this.draft);
    // Система по умолчанию разрешает классу только 2 домена.
    const homebrew = game.settings.get('daggerheart', 'Homebrew').toObject();
    if (this.draft.domains.length && homebrew.maxDomains && homebrew.maxDomains < 3) {
      await game.settings.set('daggerheart', 'Homebrew', { ...homebrew, maxDomains: 3 });
      ui.notifications.info('Круги Силы: лимит доменов класса в Homebrew поднят до 3.');
    }
    this.close();
  }
}
