export const ID = 'daggerheart-circles';
export const RUNES = ['ᚠ','ᚢ','ᚦ','ᚨ','ᚱ','ᚲ','ᚷ','ᚹ','ᚺ','ᚾ','ᛉ'];

// Новый круг добавляется строкой здесь. list — настройка со списком, effect — что выдаёт опция.
export const CIRCLES = {
  0: [
    { id: 'domain', label: 'Элементальный домен', list: 'domains' },
    { id: 'card', label: 'Дополнительная карта' },
    { id: 'profession', label: 'Профессия', list: 'professions' }
  ],
  1: [
    { id: 'trait', label: 'Черта', list: 'traits' },
    { id: 'heritage', label: 'Познать Наследие', list: 'heritage' }
  ],
  2: [
    { id: 'vessel', label: 'Сосуд +1', effect: ['flags.dh-resource-system.vesselBonus', 1] },
    { id: 'focus', label: 'Фокус +2', effect: ['flags.dh-resource-system.powerBonus', 2] }
  ],
  3: [
    { id: 'cardPerLevel', label: 'Дополнительная карта за каждый уровень' },
    { id: 'secret', label: 'Открыть одну Тайную Карту Мастера' }
  ]
};

export const LISTS = { professions: 'Профессии', traits: 'Черты', heritage: 'Наследие', secrets: 'Тайные Карты' };
export const BLOCKED = ['class', 'subclass', 'ancestry', 'community'];

export function getConfig() {
  return foundry.utils.mergeObject({ domains: [], professions: [], traits: [], heritage: [], secrets: [], libraries: [] },
    game.settings.get(ID, 'config'), { inplace: false });
}

/**
 * Приводит список тайных карт в соответствие с выбранными библиотеками.
 * Карты из библиотек сохраняются в общий список, поэтому игрокам не нужен доступ к самой библиотеке.
 * Добавленные вручную записи (без поля library) не трогаются.
 */
export async function syncLibrary(config) {
  const found = new Map();
  const loaded = new Set();
  for (const id of config.libraries) {
    const pack = game.packs.get(id);
    if (!pack) continue; // модуль с библиотекой выключен: записи и намёки не теряем
    loaded.add(id);
    for (const e of await pack.getIndex()) {
      if (!BLOCKED.includes(e.type)) found.set(e.uuid, { id: e._id, library: id });
    }
  }
  const secrets = config.secrets.filter(s => !s.library
    || (config.libraries.includes(s.library) && (!loaded.has(s.library) || found.has(s.uuid))));
  const known = new Set(secrets.map(s => s.uuid));
  for (const [uuid, e] of found) {
    if (!known.has(uuid)) secrets.push({ ...e, uuid, title: '', teaser: '' });
  }
  return { ...config, secrets };
}

export const plain = html => new DOMParser().parseFromString(html ?? '', 'text/html').body.textContent.trim();

export function domainLabel(key) {
  return game.i18n.localize(CONFIG.DH.DOMAIN.allDomains()[key]?.label ?? key);
}

export function getState(actor) {
  const s = actor.getFlag(ID, 'state') ?? {};
  return { circle: s.circle ?? 0, choices: s.choices ?? {} };
}

export async function options(actor, option) {
  const config = getConfig();
  if (option.list === 'domains') return config.domains
    .filter(key => !actor.system.domains.includes(key))
    .map(key => ({ value: key, name: domainLabel(key), text: '' }));
  const race = actor.items.find(i => i.type === 'ancestry')?.name?.toLowerCase();
  const rows = config[option.list].filter(r => !r.race || r.race.trim().toLowerCase() === race);
  const items = await Promise.all(rows.map(r => fromUuid(r.uuid).catch(() => null)));
  return items.filter(Boolean).map(i => ({ value: i.uuid, name: i.name, text: plain(i.system.description) }));
}

/** Копирует предмет персонажу. Возвращает undefined, если система отказала (например, чужой домен). */
export async function grant(actor, uuid, flags) {
  const source = await fromUuid(uuid);
  if (!source) return void ui.notifications.error('Предмет не найден или недоступен.');
  const data = source.toObject();
  delete data._id;
  foundry.utils.setProperty(data, `flags.${ID}`, flags);
  foundry.utils.setProperty(data, '_stats.compendiumSource', source.uuid);
  const [item] = await actor.createEmbeddedDocuments('Item', [data]);
  return item;
}

export const usedCards = actor => actor.items.filter(i => i.getFlag(ID, 'extra')).length;

export function extraCards(actor) {
  const { choices } = getState(actor);
  // Наградные карты: flags.daggerheart-circles.extraCards (выдаётся Active Effect).
  const reward = Number(actor.getFlag(ID, 'extraCards')) || 0;
  // Вехи Развития: выдаются Мастером из меню Daggerheart.
  const milestones = Number(actor.getFlag(ID, 'milestones')) || 0;
  return reward + milestones
    + (choices[0]?.id === 'card' ? 1 : 0)
    + (choices[3]?.id === 'cardPerLevel' ? actor.system.levelData.level.current : 0);
}

/** Бонусы ресурсов живут в одном эффекте, который всегда пересобирается из выборов. */
export async function syncEffect(actor) {
  const changes = Object.entries(getState(actor).choices).flatMap(([n, c]) => {
    const fx = CIRCLES[n]?.find(o => o.id === c.id)?.effect;
    return fx ? [{ key: fx[0], type: 'add', value: fx[1] }] : [];
  });
  const old = actor.effects.filter(e => e.getFlag(ID, 'bonus')).map(e => e.id);
  if (old.length) await actor.deleteEmbeddedDocuments('ActiveEffect', old);
  if (changes.length) await actor.createEmbeddedDocuments('ActiveEffect', [{
    name: 'Круги Силы', img: 'icons/svg/aura.svg',
    system: { changes }, flags: { [ID]: { bonus: true } }
  }]);
}
