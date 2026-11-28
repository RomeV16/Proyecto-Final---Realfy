import { CreateTicketCommentSchema } from './ticket.schema';

describe('CreateTicketCommentSchema.internalNote', () => {
  it('sin indicar es una nota interna', () => {
    expect(CreateTicketCommentSchema.parse({ content: 'hola' }).internalNote).toBe(true);
  });

  it('acepta el booleano', () => {
    expect(CreateTicketCommentSchema.parse({ content: 'hola', internalNote: false }).internalNote).toBe(false);
    expect(CreateTicketCommentSchema.parse({ content: 'hola', internalNote: true }).internalNote).toBe(true);
  });

  it('por multipart llega como texto: "false" es falso y "true" es verdadero', () => {
    expect(CreateTicketCommentSchema.parse({ content: 'hola', internalNote: 'false' }).internalNote).toBe(false);
    expect(CreateTicketCommentSchema.parse({ content: 'hola', internalNote: 'true' }).internalNote).toBe(true);
  });

  it('rechaza cualquier otro texto', () => {
    for (const value of ['', '0', '1', 'no', 'FALSE', 'yes']) {
      expect(CreateTicketCommentSchema.safeParse({ content: 'hola', internalNote: value }).success).toBe(false);
    }
  });
});
