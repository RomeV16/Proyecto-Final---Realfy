const path = require('node:path');

module.exports = (options) => {
  return {
    ...options,
    // El hilo que revisa los PDF (ADR-0024) es su propio punto de entrada: queda en dist/pdf-inspector.worker.js,
    // junto a main.js, que es donde lo busca `pdf-inspector.ts`.
    entry: {
      main: options.entry,
      'pdf-inspector.worker': path.resolve(__dirname, 'src/common/files/pdf-inspector.worker.ts'),
    },
    output: {
      ...options.output,
      filename: '[name].js',
    },
    externals: [
      ...(options.externals || []),
      // pdfmake needs to be externalized so Node.js resolves it at runtime.
      /^pdfmake\/.*/,
    ],
  };
};
