// Tiny element builder. Text always goes in as a text node (textContent), never
// as HTML: hostnames come from the devices themselves.

type Attrs = Record<string, string | boolean | ((ev: Event) => void)>;

export function el(tag: string, attrs: Attrs = {}, ...children: (string | Node | null)[]): HTMLElement {
	const node = document.createElement(tag);
	for (const [name, value] of Object.entries(attrs)) {
		if (typeof value === 'function')
			node.addEventListener(name, value);
		else if (value === true)
			node.setAttribute(name, '');
		else if (value !== false)
			node.setAttribute(name, value);
	}
	for (const child of children) {
		if (child === null)
			continue;
		node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
	}
	return node;
}
