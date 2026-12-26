import { ID, RUNES, CIRCLES, getState, options, grant, extraCards, usedCards, syncEffect } from './data.mjs';

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s));

export class CirclesWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    classes: ['dhcp'],
    position: { width: 860, height: 620 },
    window: { resizable: true },
    actions: { view: this.onView, choose: this.onChoose, reset: this.onReset, level: this.onLevel }
  };

  constructor(actor) {
    super({ id: `dhcp-${actor.id}` });
    this.actor = actor;
    this.selected = getState(actor).circle;
  }

  get title() { return `Круги Силы: ${this.actor.name}`; }
  _onFirstRender() { this.actor.apps[this.id] = this; }
  _onClose() { delete this.actor.apps[this.id]; }

  async _renderHTML() {
    const { circle, choices } = getState(this.actor);
    const n = this.selected;
    // Внешние кольца рисуются первыми, чтобы внутренние оставались кликабельными.
    const rings = [...RUNES.keys()].reverse().map(i => {
      const r = 34 + i * 24;
      const angle = (i * 137.5 - 90) * Math.PI / 180;
      const rune = r - 12;
      const x = i ? Math.cos(angle) * rune : 0, y = i ? Math.sin(angle) * rune : 0;
      const cls = [i <= circle && 'open', choices[i] && 'done', i === n && 'selected'].filter(Boolean).join(' ');
      return `<g class="ring ${cls}" data-action="view" data-circle="${i}" tabindex="0" role="button" aria-label="Круг ${i}">
        <circle r="${r}"/><circle class="seal" cx="${x}" cy="${y}" r="10"/>
        <text x="${x}" y="${y}">${RUNES[i]}</text></g>`;
    }).join('');

    const list = CIRCLES[n];
    const chosen = choices[n];
    let body;
    if (!list) body = '<p>Этот круг ещё не описан.</p>';
    else if (chosen) {
      const opt = list.find(o => o.id === chosen.id);
      body = `<div class="chosen"><h3>${esc(opt?.label ?? chosen.id)}</h3>
        ${chosen.name ? `<p><strong>${esc(chosen.name)}</strong> ${esc(chosen.text)}</p>` : ''}</div>
        ${game.user.isGM ? '<button type="button" data-action="reset">Отменить выбор</button>' : ''}`;
    } else if (n > circle) body = `<p>Круг запечатан. Его открывает Мастер.</p>
      <ul>${list.map(o => `<li>${esc(o.label)}</li>`).join('')}</ul>`;
    else body = `<p>Выберите один путь.</p>` + (await Promise.all(list.map(async o => {
      const sub = o.list ? await options(this.actor, o) : null;
      const select = sub ? `<select name="${o.id}" aria-label="${esc(o.label)}">${sub.map((s, i) =>
        `<option value="${i}" title="${esc(s.text)}">${esc(s.name)}</option>`).join('')}</select>` : '';
      return `<div class="path"><h3>${esc(o.label)}</h3>${select}
        <button type="button" data-action="choose" data-option="${o.id}" ${sub && !sub.length ? 'disabled' : ''}>Выбрать</button>${sub && !sub.length ? '<small>Мастер ещё не добавил вариантов.</small>' : ''}</div>`;
    }))).join('');

    const gm = game.user.isGM ? `<div class="gm">
      <button type="button" data-action="level" data-step="-1">Запечатать круг</button>
      <button type="button" data-action="level" data-step="1">Открыть следующий</button></div>` : '';

    return `<svg viewBox="-290 -290 580 580">${rings}</svg>
      <section><h2>${RUNES[n]} Круг ${n}</h2>${body}
      <footer><p>Открыт круг ${circle}. Бонусных карт взято: ${usedCards(this.actor)} из ${extraCards(this.actor)}.</p>${gm}</footer></section>`;
  }

  _replaceHTML(html, content) {
    content.innerHTML = html;
    content.querySelectorAll('.ring').forEach(g => g.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); g.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
    }));
  }

  static onView(event, target) {
    this.selected = Number(target.dataset.circle);
    this.render();
  }

  static async onChoose(event, target) {
    const n = this.selected;
    const option = CIRCLES[n].find(o => o.id === target.dataset.option);
    const state = getState(this.actor);
    if (state.choices[n] || n > state.circle) return;
    const index = this.element.querySelector(`select[name="${option.id}"]`)?.value;
    const picked = option.list ? (await options(this.actor, option))[index] : null;
    if (option.list && !picked) return;
    const ok = await DialogV2.confirm({
      window: { title: `Круг ${n}` },
      content: `<p>Выбрать «${esc(option.label)}${picked ? `: ${esc(picked.name)}` : ''}»? Отменить сможет только Мастер.</p>`
    });
    if (!ok || getState(this.actor).choices[n]) return;
    const choice = { id: option.id, name: picked?.name ?? '', text: picked?.text ?? '' };
    if (option.id === 'domain') {
      const cls = this.actor.system.class.value;
      if (!cls) return void ui.notifications.error('Сначала выберите класс персонажа.');
      await cls.update({ 'system.domains': [...cls.system.domains, picked.value] });
      if (!cls.system.domains.includes(picked.value)) return;
      Object.assign(choice, { domain: picked.value, classId: cls.id });
    } else if (picked) {
      const item = await grant(this.actor, picked.value, { circle: n });
      if (!item) return;
      choice.itemId = item.id;
    }
    await this.actor.setFlag(ID, `state.choices.${n}`, choice);
    await syncEffect(this.actor);
  }

  static async onReset() {
    if (!game.user.isGM) return;
    const choice = getState(this.actor).choices[this.selected];
    if (!choice) return;
    await this.actor.items.get(choice.itemId)?.delete();
    const cls = this.actor.items.get(choice.classId);
    if (cls) await cls.update({ 'system.domains': cls.system.domains.filter(d => d !== choice.domain) });
    await this.actor.unsetFlag(ID, `state.choices.${this.selected}`);
    await syncEffect(this.actor);
  }

  static async onLevel(event, target) {
    if (!game.user.isGM) return;
    const circle = Math.clamp(getState(this.actor).circle + Number(target.dataset.step), 0, 10);
    this.selected = circle;
    await this.actor.setFlag(ID, 'state.circle', circle);
  }
}
