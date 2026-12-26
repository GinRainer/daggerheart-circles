import { ID } from './data.mjs';
import { CirclesWindow } from './window.mjs';
import { CirclesConfig } from './config.mjs';
import { CardsWindow, registerCards } from './cards.mjs';

Hooks.once('init', () => {
  game.settings.register(ID, 'config', { scope: 'world', config: false, type: Object, default: {} });
  game.settings.registerMenu(ID, 'configMenu', {
    name: 'Круги Силы: домены и списки', label: 'Настроить', icon: 'fa-solid fa-scroll',
    type: CirclesConfig, restricted: true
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
