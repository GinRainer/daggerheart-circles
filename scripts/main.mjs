import { ID, getConfig } from './data.mjs';
import { CirclesWindow } from './window.mjs';
import { CirclesConfig } from './config.mjs';
import { CardsWindow, registerCards, refreshCards, warmUp } from './cards.mjs';
import { registerMenuSection } from './milestones.mjs';

Hooks.once('init', () => {
  game.settings.register(ID, 'config', { scope: 'world', config: false, type: Object, default: {}, onChange: refreshCards });
  game.settings.registerMenu(ID, 'configMenu', {
    name: 'Круги Силы: домены и списки', label: 'Настроить', icon: 'fa-solid fa-scroll',
    type: CirclesConfig, restricted: true
  });
  registerCards();
  registerMenuSection();
});

// Индексы компендиумов загружаем заранее, чтобы окно не ждало их при первом открытии.
Hooks.once('ready', () => setTimeout(warmUp, 3000));

// Разовый перенос тайных карт, добавленных через окно карт в версиях до 0.3.0.
Hooks.once('ready', async () => {
  if (game.users.activeGM?.id !== game.user.id) return;
  const old = game.settings.get(ID, 'secrets');
  if (!old.length) return;
  const config = getConfig();
  for (const { id, uuid, hint } of old) {
    const same = config.secrets.find(s => s.uuid === uuid);
    // Старый id сохраняем: по нему записано, кому карта уже раскрыта.
    if (same) Object.assign(same, { id, teaser: same.teaser || hint });
    else config.secrets.push({ id, uuid, title: '', teaser: hint });
  }
  await game.settings.set(ID, 'config', config);
  await game.settings.set(ID, 'secrets', []);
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
