// Раздел «Круги Силы» в меню Daggerheart (только для Мастера).
import { ID, getState } from './data.mjs';

const { DialogV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s));

/** Персонажи игроков. */
const heroes = () => game.actors.filter(a => a.type === 'character' && a.hasPlayerOwner)
  .sort((a, b) => a.name.localeCompare(b.name));

const owners = actor => game.users.filter(u => !u.isGM && actor.testUserPermission(u, 'OWNER')).map(u => u.name).join(', ');

/** Окно выбора получателей. Возвращает список персонажей или null. */
async function pickHeroes(title) {
  const all = heroes();
  if (!all.length) return void ui.notifications.warn('Нет персонажей, которыми владеют игроки.');
  const rows = all.map(a => `<label style="display:flex;align-items:center;gap:8px">
    <input type="checkbox" name="hero" value="${a.id}"> ${esc(a.name)} <small>${esc(owners(a))}</small></label>`).join('');
  return DialogV2.wait({
    window: { title },
    position: { width: 420 },
    content: `<fieldset>${rows}</fieldset>`,
    rejectClose: false,
    buttons: [
      {
        action: 'selected', label: 'Выдать выбранным', default: true,
        callback: (event, button) => {
          const ids = [...button.form.querySelectorAll('[name="hero"]:checked')].map(i => i.value);
          if (!ids.length) ui.notifications.warn('Никто не выбран.');
          return all.filter(a => ids.includes(a.id));
        }
      },
      { action: 'all', label: 'Выдать всем', callback: () => all }
    ]
  });
}

async function grantTo(title, apply) {
  const picked = await pickHeroes(title);
  if (!Array.isArray(picked) || !picked.length) return;
  for (const actor of picked) await apply(actor);
  ui.notifications.info(`${title}: ${picked.map(a => a.name).join(', ')}.`);
}

// Отдельный флаг, чтобы не смешиваться с extraCards, который меняют Active Effect.
const giveMilestone = () => grantTo('Веха Развития', actor =>
  actor.setFlag(ID, 'milestones', (Number(actor.getFlag(ID, 'milestones')) || 0) + 1));

const giveCircle = () => grantTo('Новый Круг', actor =>
  actor.setFlag(ID, 'state.circle', Math.min(getState(actor).circle + 1, 10)));

export function registerMenuSection() {
  Hooks.on('renderDaggerheartMenu', app => {
    if (!game.user.isGM || app.element.querySelector('.dhcp-menu')) return;
    const anchor = app.element.querySelector('fieldset');
    if (!anchor) return;
    const box = document.createElement('fieldset');
    box.className = 'dhcp-menu';
    box.innerHTML = `<legend>Круги Силы</legend>
      <div class="menu-options-container"><div class="menu-options-inner-container">
        <button type="button" class="full-length" data-grant="milestone">Выдать Веху Развития</button>
        <button type="button" class="full-length" data-grant="knowledge" disabled>Выдать Веху Познания (позже)</button>
        <button type="button" class="full-length" data-grant="circle">Выдать новый Круг</button>
      </div></div>`;
    box.querySelector('[data-grant="milestone"]').addEventListener('click', giveMilestone);
    box.querySelector('[data-grant="circle"]').addEventListener('click', giveCircle);
    anchor.before(box);
  });
}
