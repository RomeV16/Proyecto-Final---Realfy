// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderEs } from '../index-data/test-utils';
import { SubmittedDataBadge } from './submitted-data-badge';

describe('SubmittedDataBadge', () => {
  it('CP-4727: no muestra nada si lo enviado coincide con la ficha', () => {
    const { container } = renderEs(<SubmittedDataBadge submittedName={null} submittedPhone={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('CP-4727: muestra el aviso con el nombre y el teléfono enviados', () => {
    renderEs(<SubmittedDataBadge submittedName="Juan Otro" submittedPhone="+54 11 5555-0000" />);
    expect(screen.getByText('Datos enviados distintos a la ficha')).toBeInTheDocument();
    expect(screen.getByText('Nombre enviado: Juan Otro')).toBeInTheDocument();
    expect(screen.getByText('Teléfono enviado: +54 11 5555-0000')).toBeInTheDocument();
  });

  it('CP-4727: muestra solo lo que difiere', () => {
    renderEs(<SubmittedDataBadge submittedPhone="1155550000" />);
    expect(screen.queryByText(/Nombre enviado/)).not.toBeInTheDocument();
    expect(screen.getByText('Teléfono enviado: 1155550000')).toBeInTheDocument();
  });
});
