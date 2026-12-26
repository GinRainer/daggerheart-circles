import { ID, LISTS } from './data.mjs';
import { CirclesWindow } from './window.mjs';
import { CardsWindow, registerCards } from './cards.mjs';

const { ApplicationV2 } = foundry.applications.api;

class ListsConfig extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: 'dhcp-lists', classes: ['dhcp-lists'], tag: 'form',
    position: { width: 600 }, window: { title: 'Круги Силы: списки' },
    form: { handler: this.save, closeOnSubmit: true }
  };
  async _renderHTML() {
    return Object.entries(LISTS).map(([key, [label]]) =>
      `<label>${label}<textarea name="${key}" rows="7">${foundry.utils.escapeHTML(game.settings.get(ID, key))}</textarea></label>`
    ).join('') + '<p>Одна строка на вариант: Название | Описание</p><button type="submit">Сохранить списки</button>';
  }
  _replaceHTML(html, content) { content.innerHTML = html; }
  static async save(event, form, data) {
    for (const [key, value] of Object.entries(data.object)) await game.settings.set(ID, key, value);
  }
}

Hooks.once('init', () => {
  for (const [key, [name, value]] of Object.entries(LISTS)) {
    game.settings.register(ID, key, { name, scope: 'world', config: false, type: String, default: value });
  }
  game.settings.registerMenu(ID, 'lists', {
    name: 'Списки профессий, черт и наследия', label: 'Редактировать', icon: 'fa-solid fa-scroll',
    type: ListsConfig, restricted: true
  });
  registerCards();
});

// Кнопки в заголовке окна: не трогают разметку листа, поэтому работают и с другими листами.
Hooks.on('renderCharacterSheet', app => {
  const actor = app.document;
  const header = app.element.querySelector('.window-header');
  if (!actor?.isOwner || actor.type !== 'character' || !header || header.querySelector('.dhcp-open')) return;
  for (const [label, Window] of [['ᛉ Круги Силы', CirclesWindow], ['ᚱ Карты', CardsWindow]]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dhcp-open';
    button.textContent = label;
    button.addEventListener('click', () => new Window(actor).render({ force: true }));
    header.insertBefore(button, header.querySelector('[data-action="close"]'));
  }
});
