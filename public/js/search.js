// Search box with suggestions, used on the home page, in the portfolio form and on Reports.
import { searchMasterUniverse } from "./engine.js";
import { callApi, esc, loadMaster, ticker } from "./util.js";

export function attachStockSearch(input, list, onPick) {
  let items = [];
  let active = -1;
  let turn = 0;
  let timer = null;

  const close = () => {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    active = -1;
  };
  const draw = () => {
    list.innerHTML = items
      .map((x, i) => `<li role="option" id="${list.id}-${i}" data-i="${i}" aria-selected="${i === active}"><span>${esc(x.name)}</span><small>${esc(ticker(x.symbol))} · ${x.symbol.endsWith(".BO") ? "BSE" : "NSE"}</small></li>`)
      .join("");
    list.hidden = items.length === 0;
    input.setAttribute("aria-expanded", String(items.length > 0));
    if (active >= 0) input.setAttribute("aria-activedescendant", `${list.id}-${active}`);
    else input.removeAttribute("aria-activedescendant");
  };
  const pick = (x) => {
    turn += 1;
    clearTimeout(timer);
    close();
    onPick(x);
  };

  const localHits = async (q) =>
    searchMasterUniverse(q, await loadMaster()).slice(0, 6).map((m) => ({ symbol: m.symbol, name: m.item.name, exact: m.matchType === "exact" }));

  async function lookup(q) {
    const mine = ++turn;
    const local = await localHits(q);
    if (mine !== turn) return null;
    items = local;
    active = -1;
    draw();
    try {
      const { results } = await callApi(`search?q=${encodeURIComponent(q)}`);
      if (mine !== turn) return null;
      // The full search ranks better than the small index, so its order wins
      items = results.length ? results : local;
      draw();
    } catch {
      if (mine !== turn) return null; // the small index still answers
    }
    return items;
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) {
      turn += 1;
      items = [];
      return close();
    }
    timer = setTimeout(() => lookup(q), 200);
  });
  input.addEventListener("keydown", (e) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length && !list.hidden) {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      draw();
    } else if (e.key === "Escape") close();
    else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0) pick(items[active]);
      else submit();
    }
  });
  input.addEventListener("blur", () => setTimeout(() => document.activeElement !== input && close(), 150));
  list.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-i]");
    if (!li) return;
    e.preventDefault();
    pick(items[Number(li.dataset.i)]);
  });

  /** Goes straight to the stock when only one fits; otherwise leaves the choices open. */
  async function submit() {
    const q = input.value.trim();
    input.focus(); // clicking the button moved focus away, which would close the choices
    if (q.length < 2) return;
    clearTimeout(timer);
    const found = await lookup(q);
    if (!found) return;
    const exact = found.find((x) => x.exact);
    if (exact || found.length === 1) pick(exact || found[0]);
    else if (!found.length) {
      list.innerHTML = `<li class="none">No company found for “${esc(q)}”. Try one word of the name, or the NSE symbol.</li>`;
      list.hidden = false;
    }
  }
  return { submit };
}
