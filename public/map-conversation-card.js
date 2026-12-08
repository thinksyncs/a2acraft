let nextBodyId = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

// Use text nodes so saved conversations can never introduce markup or controls.
export function createMapConversationCard({id, name, title, preview, entries, transit, showTitle = true, actions = []}) {
  const card = element('div', 'village-context-stop');
  card.dataset.conversationId = id;
  const toggle = element('button', 'village-context-row');
  toggle.type = 'button';
  const heading = element('span', 'village-context-heading');
  if (showTitle && title) heading.append(element('strong', 'village-context-title', title));
  if (name && name !== title) heading.append(element('small', 'village-context-name', name));
  const caret = element('span', 'village-context-caret', '⌄');
  caret.setAttribute('aria-hidden', 'true');
  const excerpt = element('span', 'village-context-preview', preview);
  if (transit) heading.append(element('small', 'village-context-transit', transit));
  heading.append(caret);
  const firstRole = element('small', 'village-context-role', entries[0]?.label);
  toggle.append(heading, excerpt, firstRole);

  const body = element('div', 'village-context-body');
  body.id = 'village-context-body-' + ++nextBodyId;
  toggle.setAttribute('aria-controls', body.id);
  // Always name the control, even when a repeated heading and its excerpt are hidden.
  toggle.setAttribute('aria-label', [name, title !== name ? title : '', preview].filter(Boolean).join(' · '));
  card.append(toggle, body);

  let rendered = false;
  card.setExpanded = expanded => {
    if (expanded && !rendered) {
      for (const [index, {label, text}] of entries.entries()) {
        const turn = element('section', 'village-context-turn');
        if (index) turn.append(element('small', 'village-context-role', label));
        turn.append(element('p', 'village-context-message', text));
        body.append(turn);
      }
      if (actions.length) {
        const footer = element('div', 'village-context-actions');
        footer.append(...actions);
        body.append(footer);
      }
      rendered = true;
    }
    toggle.setAttribute('aria-expanded', String(expanded));
    body.hidden = !expanded;
    excerpt.hidden = expanded;
    firstRole.hidden = !expanded;
    card.dataset.expanded = String(expanded);
  };
  toggle.onclick = () => card.setExpanded(body.hidden);
  card.onkeydown = event => {
    if (event.key === 'Escape' && !body.hidden) {
      event.preventDefault();
      event.stopPropagation();
      card.setExpanded(false);
      toggle.focus();
    }
  };
  card.setExpanded(false);
  return card;
}
