/** Tiny DOM builder. Strings become text nodes, so hunt content is never parsed as HTML. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') node.className = value;
    else if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export async function api(path, { method = 'GET', token, body } = {}) {
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(body && { 'content-type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error('Can’t reach the server. Check your connection and try again.'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed.'), { status: res.status, data });
  return data;
}

/** Destructive buttons ask for a second tap instead of opening a blocking dialog. */
export function confirmButton(label, confirmLabel, action, props = {}) {
  let timer;
  const button = el('button', { type: 'button', ...props }, label);
  button.addEventListener('click', () => {
    if (!timer) {
      button.textContent = confirmLabel;
      timer = setTimeout(() => { button.textContent = label; timer = undefined; }, 4000);
      return;
    }
    clearTimeout(timer);
    timer = undefined;
    button.textContent = label;
    action();
  });
  return button;
}
