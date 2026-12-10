// The menu uses the same actions as the row buttons, including Send to All.
export function attachManagerMenu(row, entries, trigger) {
  function openMenu(event) {
    event.preventDefault();
    document.querySelector('.manager-context-menu')?.remove();

    const menu = document.createElement('div');
    menu.className = 'manager-context-menu';
    menu.popover = 'auto';
    menu.setAttribute('role', 'menu');
    const items = typeof entries === 'function' ? entries() : entries;
    const buttons = items.map(([label, target, enabled = true]) => {
      const button = document.createElement('button');
      button.disabled = !enabled;
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.textContent = label;
      button.addEventListener('click', () => {
        menu.hidePopover();
        if (!row.isConnected) return;
        if (typeof target === 'function') target(); else target.click();
      });
      menu.append(button);
      return button;
    }).filter(button => !button.disabled);
    menu.addEventListener('keydown', key => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[key.key];
      if (!step || !buttons.length) return;
      key.preventDefault();
      buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length].focus();
    });
    menu.addEventListener('toggle', e => {
      if (e.newState === 'closed') menu.remove();
    });
    document.body.append(menu);
    menu.showPopover();
    const anchor = (trigger || row).getBoundingClientRect();
    const usePointer = event.type === 'contextmenu' && (event.clientX || event.clientY);
    const x = usePointer ? event.clientX : anchor.left;
    const y = usePointer ? event.clientY : anchor.bottom;
    menu.style.left = Math.max(0, Math.min(x, innerWidth - menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(0, Math.min(y, innerHeight - menu.offsetHeight)) + 'px';
    buttons[0]?.focus();
  }
  row.addEventListener('contextmenu', openMenu);
  trigger?.addEventListener('click', openMenu);
}
