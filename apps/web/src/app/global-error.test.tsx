import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import GlobalError from './global-error';

/** Busca en el árbol de elementos el primero que cumple la condición. */
function find(node: ReactNode, test: (el: ReactElement<{ children?: ReactNode; onClick?: () => void }>) => boolean): ReactElement<{ onClick?: () => void }> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, test);
      if (hit) return hit;
    }
    return null;
  }
  if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) return null;
  return test(node) ? node : find(node.props.children, test);
}

describe('CP-1562: la pantalla de error del layout raíz no depende de mensajes', () => {
  it('muestra el texto fijo en los dos idiomas', () => {
    const html = renderToStaticMarkup(<GlobalError error={new Error('falló el layout')} reset={() => {}} />);
    expect(html).toContain('No pudimos mostrar esta pantalla');
    expect(html).toContain('We couldn&#x27;t show this screen');
    expect(html).toContain('Reintentar · Retry');
  });

  it('el botón vuelve a intentar', () => {
    const reset = vi.fn();
    const tree = GlobalError({ error: new Error('falló el layout'), reset });
    const button = find(tree, (el) => el.type === 'button');
    expect(button).not.toBeNull();
    button?.props.onClick?.();
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
