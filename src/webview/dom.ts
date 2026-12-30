type Child = Node | string | undefined | false;
type Props = Record<string, string | number | boolean | undefined | ((event: never) => void)>;

/** Makes an element. Text is always set as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
	const element = document.createElement(tag);

	for (const [name, value] of Object.entries(props)) {
		if (value === undefined || value === false) continue;

		if (typeof value === "function") {
			element.addEventListener(name, value as unknown as EventListener);
		} else if (name === "value") {
			(element as HTMLInputElement).value = String(value);
		} else {
			element.setAttribute(name, value === true ? "" : String(value));
		}
	}

	element.append(...children.filter((child): child is Node | string => child !== undefined && child !== false));

	return element;
}

/** Replaces what is in an element and keeps the focus on the same control. */
export function fill(target: HTMLElement, ...children: Child[]): void {
	const active = target.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;

	target.replaceChildren(...children.filter((child): child is Node | string => child !== undefined && child !== false));

	if (active) target.querySelector<HTMLElement>(`[data-key="${CSS.escape(active)}"]`)?.focus();
}
